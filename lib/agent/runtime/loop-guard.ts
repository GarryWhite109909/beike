/**
 * Loop guard — the observation half of runaway protection.
 *
 * ## The gap this closes
 *
 * A course build is a long tool loop: `generate_scene` → `patch_stage` →
 * `verify_scene`, repeated until the page is right. When one step fails for a
 * reason the model cannot see how to fix, the loop does not converge — it
 * repeats the same call, or the same failing call with cosmetically different
 * arguments, until the session's attempt budget runs out. The session then ends
 * with nothing to show, and the transcript reads like the model was stuck
 * rather than like the model was TOLD it was stuck.
 *
 * So this module watches the settled tool calls and says so — once.
 *
 * ## The discipline
 *
 *  - Three signals, all computed from one settled tool call:
 *      `same_error_family`        the same tool failed the same way again;
 *      `unchanged_progress_repeat` the same call returned the same result, so
 *                                  nothing moved;
 *      `exact_action_repeat`      the same tool ran with identical arguments.
 *  - The SECOND occurrence is only observed (and reported to `onObserve`). The
 *    THIRD earns one reminder.
 *  - One reminder per run. After that the guard stays silent: a model that was
 *    told and kept going is a different problem from a model that was never
 *    told, and repeating the note turns it into noise the model learns to skip.
 *  - It never blocks a tool, never terminates a turn, and never rewrites a
 *    result beyond appending its own note.
 *
 * ## Why the note rides the tool result
 *
 * `agent.steer()` queues a message for the next turn boundary, where the
 * runner already treats a queued steer as a user message owed an answer. A
 * reminder that arrives as a user turn reads like the user said it. Appending
 * one text block to the tool result the model is about to read puts the note
 * next to the evidence that caused it, and cannot be mistaken for the user's
 * voice.
 *
 * ## Fingerprints
 *
 * A fingerprint is an HMAC over a canonical walk of the value, STREAMED: the
 * walk feeds the digest incrementally, so a megabyte of tool arguments never
 * becomes a megabyte of string. Only the digest is kept — never the arguments —
 * so the guard's memory is a fixed number of small keys no matter what a tool
 * was handed. The HMAC key is random per process, so a digest that leaks into
 * a log says nothing about its payload and no argument can be crafted to
 * collide with another.
 */
import { createHmac, randomBytes } from 'node:crypto';

export type LoopSignal = 'same_error_family' | 'unchanged_progress_repeat' | 'exact_action_repeat';

export interface LoopObservation {
  toolName: string;
  /** Validated arguments the tool ran with. */
  args: unknown;
  isError: boolean;
  /** The settled tool result (`content` + `details`), used for the no-progress signal. */
  result?: unknown;
}

export interface LoopReminder {
  signal: LoopSignal;
  toolName: string;
  occurrences: number;
  /** The note to append to the tool result. Already says it is not the user's voice. */
  text: string;
}

export interface LoopGuardOptions {
  /** Occurrence at which a repeat is merely observed. Default 2. */
  observeAt?: number;
  /** Occurrence at which the single reminder is earned. Default 3. */
  remindAt?: number;
  /** Tools whose repetition is legitimate (polling). */
  exemptTools?: Iterable<string>;
  /** Telemetry seam: called once per key when a repeat is first observed. */
  onObserve?: (signal: LoopSignal, toolName: string, occurrences: number) => void;
  /** Tracked fingerprint keys before the least recently used one is dropped. Default 256. */
  maxKeys?: number;
  /** Object/array depth walked while fingerprinting. Default 32. */
  maxDepth?: number;
  /** Values visited while fingerprinting one key. Default 20_000. */
  maxNodes?: number;
}

export interface LoopGuard {
  /** Feed one settled tool call. Returns the reminder when this call earned it. */
  observe(observation: LoopObservation): LoopReminder | undefined;
  /** Run boundary: forget the counts and re-arm the single reminder. */
  reset(): void;
  /** Whether this run already spent its reminder. */
  readonly reminded: boolean;
}

const FINGERPRINT_KEY = randomBytes(32);

interface FingerprintLimits {
  maxDepth: number;
  maxNodes: number;
}

/**
 * Canonical, streaming walk. Keys are sorted, arrays keep order, and every
 * value carries a type tag so `"1"` and `1` cannot collide.
 */
function fingerprint(value: unknown, limits: FingerprintLimits): string {
  const hash = createHmac('sha256', FINGERPRINT_KEY);
  let nodes = 0;
  const write = (chunk: string) => hash.update(chunk);

  const walk = (current: unknown, depth: number, ancestors: Set<object>): void => {
    if (nodes++ > limits.maxNodes) {
      write('\u0000budget');
      return;
    }
    if (current === null) {
      write('null');
      return;
    }
    switch (typeof current) {
      case 'string':
        write('s');
        // A long string is hashed as-is: `JSON.stringify` would copy it, and
        // the whole point is to keep a large payload out of memory twice.
        if (current.length <= 4096) write(JSON.stringify(current));
        else {
          write(String(current.length));
          hash.update(current);
        }
        return;
      case 'number':
      case 'boolean':
      case 'bigint':
        write(`${typeof current}:${String(current)}`);
        return;
      case 'undefined':
        write('undefined');
        return;
      case 'function':
      case 'symbol':
        write(typeof current);
        return;
      default:
        break;
    }
    const object = current as object;
    if (ancestors.has(object)) {
      write('\u0000cycle');
      return;
    }
    if (depth >= limits.maxDepth) {
      write('\u0000deep');
      return;
    }
    ancestors.add(object);
    if (Array.isArray(object)) {
      write('[');
      for (let index = 0; index < object.length; index += 1) {
        if (index > 0) write(',');
        walk(object[index], depth + 1, ancestors);
      }
      write(']');
    } else if (object instanceof Date) {
      write(`date:${object.toISOString()}`);
    } else if (object instanceof Map) {
      write('map{');
      for (const [key, entry] of [...object.entries()].sort((a, b) =>
        String(a[0]).localeCompare(String(b[0])),
      )) {
        walk(key, depth + 1, ancestors);
        write('=>');
        walk(entry, depth + 1, ancestors);
        write(',');
      }
      write('}');
    } else if (object instanceof Set) {
      write('set[');
      for (const entry of object) {
        walk(entry, depth + 1, ancestors);
        write(',');
      }
      write(']');
    } else {
      const prototype = Object.getPrototypeOf(object);
      const plain = prototype === Object.prototype || prototype === null;
      write(plain ? 'obj{' : `obj:${object.constructor?.name ?? 'unknown'}{`);
      for (const key of Object.keys(object).sort()) {
        write(JSON.stringify(key));
        write(':');
        walk((object as Record<string, unknown>)[key], depth + 1, ancestors);
        write(',');
      }
      write('}');
    }
    ancestors.delete(object);
  };

  walk(value, 0, new Set());
  return hash.digest('base64url');
}

/** Bounded text of a tool result, for the error family. */
function resultText(result: unknown): string {
  const parts: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) parts.push(value);
  };
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    if (Array.isArray(record.content)) {
      for (const block of record.content) {
        if (block && typeof block === 'object') push((block as { text?: unknown }).text);
      }
    }
    push(record.errorMessage);
    if (record.details && typeof record.details === 'object') {
      const details = record.details as Record<string, unknown>;
      push(details.error);
      push(details.message);
      push(details.reason);
    }
  }
  return parts.join(' \n ').slice(0, 4000);
}

/**
 * The error's family: what stays the same when the model retries with
 * different numbers, ids or paths. Volatile tokens are erased so two failures
 * that differ only in a timestamp or an id are one family.
 */
function errorFamily(result: unknown): string {
  const text = resultText(result)
    .toLowerCase()
    .replace(/\b[0-9a-f]{8,}\b/g, '#')
    .replace(/\d+(\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 240) || 'unknown';
}

function reminderText(signal: LoopSignal, toolName: string, occurrences: number): string {
  const what =
    signal === 'same_error_family'
      ? `has now failed with the same error ${occurrences} times`
      : signal === 'unchanged_progress_repeat'
        ? `returned the same result ${occurrences} times, so nothing has changed`
        : `ran with identical arguments ${occurrences} times`;
  return [
    'Loop guard (a temporary note for this turn — not from the user, and not something to save into memory, skills or the course):',
    `\`${toolName}\` ${what}.`,
    "Repeating it again will not change the outcome. Change the approach instead: read the failure and fix its cause, use a different tool or arguments, or — when the decision is the user's — call `ask_user`.",
  ].join(' ');
}

export function createLoopGuard(options: LoopGuardOptions = {}): LoopGuard {
  const observeAt = options.observeAt ?? 2;
  const remindAt = options.remindAt ?? 3;
  const exempt = new Set(
    options.exemptTools ?? ['wait_for_materials', 'task_output', 'process_output'],
  );
  const maxKeys = options.maxKeys ?? 256;
  const limits: FingerprintLimits = {
    maxDepth: options.maxDepth ?? 32,
    maxNodes: options.maxNodes ?? 20_000,
  };
  const counts = new Map<string, number>();
  let reminded = false;

  const bump = (key: string): number => {
    const next = (counts.get(key) ?? 0) + 1;
    counts.delete(key);
    counts.set(key, next);
    if (counts.size > maxKeys) {
      const oldest = counts.keys().next().value;
      if (oldest !== undefined) counts.delete(oldest);
    }
    return next;
  };

  return {
    get reminded() {
      return reminded;
    },
    reset() {
      counts.clear();
      reminded = false;
    },
    observe({ toolName, args, isError, result }: LoopObservation): LoopReminder | undefined {
      if (exempt.has(toolName)) return undefined;
      const candidates: Array<{ signal: LoopSignal; key: string }> = [
        // An error loop is the one the model cannot see from inside; a
        // no-progress loop is next; a bare repeated action is last.
        ...(isError
          ? [
              {
                signal: 'same_error_family' as const,
                key: fingerprint(['error', toolName, errorFamily(result)], limits),
              },
            ]
          : []),
        ...(!isError
          ? [
              {
                signal: 'unchanged_progress_repeat' as const,
                key: fingerprint(['progress', toolName, args, result], limits),
              },
            ]
          : []),
        {
          signal: 'exact_action_repeat' as const,
          key: fingerprint(['action', toolName, args], limits),
        },
      ];

      let earned: { signal: LoopSignal; occurrences: number } | undefined;
      let observed: { signal: LoopSignal; occurrences: number } | undefined;
      for (const candidate of candidates) {
        const occurrences = bump(candidate.key);
        // One telemetry line per call, for the signal that explains it best:
        // a call can repeat as an action AND as an unchanged result, and two
        // lines for one call read like two problems.
        if (!observed && occurrences === observeAt)
          observed = { signal: candidate.signal, occurrences };
        if (!earned && !reminded && occurrences >= remindAt) {
          earned = { signal: candidate.signal, occurrences };
        }
      }
      if (observed) options.onObserve?.(observed.signal, toolName, observed.occurrences);
      if (!earned) return undefined;
      reminded = true;
      return {
        ...earned,
        toolName,
        text: reminderText(earned.signal, toolName, earned.occurrences),
      };
    },
  };
}
