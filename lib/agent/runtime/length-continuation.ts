/**
 * Seamless output-limit continuation.
 *
 * When an assistant reply ends because of the model output limit, the wrapper
 * requests the continuation in the same logical reply, appends the new text
 * (and any complete tool calls) and releases one merged done event. A reply
 * truncated inside a tool call is never continued: stream-fn removed those
 * calls and marked the message as provenance-only, so it keeps its original
 * failure semantics.
 */
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
  type Context as PiContext,
  type Message as PiMessage,
  type TextContent,
  type ToolCall,
} from '@earendil-works/pi-ai';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import { getLengthToolCallCount } from './length-stop';

export const DEFAULT_LENGTH_CONTINUATION_INSTRUCTION =
  'Your previous response was cut off by the model output limit. Continue immediately from the exact point where it stopped. Do not repeat any earlier text, do not write an introduction or summary, and do not restart code fences or formatting.';

export const MAX_LENGTH_CONTINUATIONS = 6;

export interface LengthContinuationEvent {
  type: 'continued' | 'completed' | 'truncated' | 'failed';
  continuation: number;
  appendedChars?: number;
  reason?: string;
}

export interface LengthContinuationOptions {
  /** Maximum continuation requests per assistant reply; 0 disables. Default 2. */
  maxContinuations?: number;
  instruction?: string;
  onEvent?: (event: LengthContinuationEvent) => void;
  now?: () => number;
}

type DoneEvent = Extract<AssistantMessageEvent, { type: 'done' }>;
type ErrorEvent = Extract<AssistantMessageEvent, { type: 'error' }>;
type ContinuationReason = 'stop' | 'length' | 'toolUse';

interface ContinuationOutcome {
  done?: DoneEvent;
  error?: ErrorEvent;
  thrown?: unknown;
  aborted: boolean;
}

function clampMaxContinuations(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 2;
  return Math.min(MAX_LENGTH_CONTINUATIONS, Math.max(0, Math.floor(value)));
}

function extractText(message: AssistantMessage): string {
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
}

function cloneUsage(usage: AssistantMessage['usage']): AssistantMessage['usage'] {
  return { ...usage, cost: { ...usage.cost } };
}

function addUsage(
  total: AssistantMessage['usage'],
  part: AssistantMessage['usage'],
): AssistantMessage['usage'] {
  const additive = (left: number, right: number) =>
    Number.isFinite(left) && Number.isFinite(right) ? left + right : (left ?? 0) + (right ?? 0);
  return {
    input: additive(total.input, part.input),
    output: additive(total.output, part.output),
    cacheRead: additive(total.cacheRead, part.cacheRead),
    cacheWrite: additive(total.cacheWrite, part.cacheWrite),
    totalTokens: additive(total.totalTokens, part.totalTokens),
    cost: {
      input: additive(total.cost.input, part.cost.input),
      output: additive(total.cost.output, part.cost.output),
      cacheRead: additive(total.cost.cacheRead, part.cost.cacheRead),
      cacheWrite: additive(total.cost.cacheWrite, part.cost.cacheWrite),
      total: additive(total.cost.total, part.cost.total),
    },
  };
}

function terminalMessage(stopReason: 'error' | 'aborted', message: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'unknown',
    provider: 'unknown',
    model: 'maic-connector',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    errorMessage: message,
    timestamp: Date.now(),
  };
}

export function isContinuableLengthReply(
  event: AssistantMessageEvent,
  maxContinuations: number,
): event is DoneEvent {
  if (maxContinuations <= 0) return false;
  if (event.type !== 'done' || event.reason !== 'length') return false;
  const message = event.message;
  if (getLengthToolCallCount(message) !== undefined) return false;
  if (message.content.some((block) => block.type === 'toolCall')) return false;
  if (!message.content.some((block) => block.type === 'text')) return false;
  return extractText(message).trim().length > 0;
}

export function withLengthContinuation(
  streamFn: StreamFn,
  options: LengthContinuationOptions = {},
): StreamFn {
  const maxContinuations = clampMaxContinuations(options.maxContinuations);
  const instruction = options.instruction ?? DEFAULT_LENGTH_CONTINUATION_INSTRUCTION;
  const now = options.now ?? Date.now;

  return ((model, context, streamOptions) => {
    const output = createAssistantMessageEventStream();
    const signal = streamOptions?.signal;

    const notify = (event: LengthContinuationEvent): void => {
      if (!options.onEvent) return;
      try {
        options.onEvent(event);
      } catch {
        // Observers never alter a model call.
      }
    };

    const pushAborted = (event?: ErrorEvent): void => {
      if (event) {
        output.push(event);
        return;
      }
      const message = terminalMessage(
        'aborted',
        typeof signal?.reason === 'string' && signal.reason.trim()
          ? signal.reason
          : 'Operation aborted',
      );
      output.push({ type: 'error', reason: 'aborted', error: message });
    };

    const run = async (): Promise<void> => {
      let initialDone: DoneEvent | undefined;
      let initialError: ErrorEvent | undefined;
      let startForwarded = false;

      try {
        const inner = await streamFn(model, context, streamOptions);
        if (!inner || typeof inner[Symbol.asyncIterator] !== 'function') {
          throw new Error('LLM stream function returned no stream');
        }
        for await (const event of inner) {
          if (event.type === 'done') {
            initialDone = event;
            break;
          }
          if (event.type === 'error') {
            initialError = event;
            break;
          }
          if (event.type === 'start') {
            if (!startForwarded) {
              output.push(event);
              startForwarded = true;
            }
            continue;
          }
          output.push(event);
        }
      } catch (error) {
        const message = terminalMessage(
          'error',
          error instanceof Error && error.message ? error.message : 'Model request failed',
        );
        initialError = { type: 'error', reason: 'error', error: message };
      }

      if (initialError) {
        output.push(initialError);
        return;
      }
      if (signal?.aborted) {
        pushAborted();
        return;
      }
      if (!initialDone) {
        const message = terminalMessage('error', 'LLM stream ended without a terminal event');
        output.push({ type: 'error', reason: 'error', error: message });
        return;
      }

      if (!isContinuableLengthReply(initialDone, maxContinuations)) {
        output.push(initialDone);
        return;
      }

      const initialMessage = initialDone.message;
      let appendedText = '';
      let continuationToolCalls: ToolCall[] = [];
      let mergedUsage = cloneUsage(initialMessage.usage);
      let continuations = 0;

      const finalize = (reason: ContinuationReason): void => {
        const content = initialMessage.content.map((block) => ({ ...block }));
        let textContentIndex = -1;
        for (let index = content.length - 1; index >= 0; index -= 1) {
          if (content[index]?.type === 'text') {
            textContentIndex = index;
            break;
          }
        }
        if (appendedText) {
          if (textContentIndex >= 0) {
            const current = content[textContentIndex] as TextContent;
            content[textContentIndex] = { ...current, text: current.text + appendedText };
          } else {
            content.push({ type: 'text', text: appendedText });
            textContentIndex = content.length - 1;
          }
        }
        const toolCallIndices: number[] = [];
        for (const toolCall of continuationToolCalls) {
          content.push(toolCall);
          toolCallIndices.push(content.length - 1);
        }
        const merged: AssistantMessage = {
          ...initialMessage,
          content,
          usage: mergedUsage,
          stopReason: reason,
        };
        if (appendedText) {
          output.push({
            type: 'text_delta',
            contentIndex: textContentIndex,
            delta: appendedText,
            partial: merged,
          });
        }
        continuationToolCalls.forEach((toolCall, position) => {
          const index = toolCallIndices[position]!;
          output.push({ type: 'toolcall_start', contentIndex: index, partial: merged });
          output.push({ type: 'toolcall_end', contentIndex: index, toolCall, partial: merged });
        });
        output.push({
          type: 'done',
          reason: reason === 'toolUse' ? 'toolUse' : reason === 'length' ? 'length' : 'stop',
          message: merged,
        });
        notify({
          type: reason === 'length' ? 'truncated' : 'completed',
          continuation: continuations,
          appendedChars: appendedText.length,
          reason,
        });
      };

      const requestContinuation = async (fullText: string): Promise<ContinuationOutcome> => {
        const history: AssistantMessage = {
          ...initialMessage,
          content: [{ type: 'text', text: fullText }],
          stopReason: 'stop',
          timestamp: now(),
        };
        const followUp = {
          role: 'user',
          content: [{ type: 'text', text: instruction }],
          timestamp: now(),
        } as PiMessage;
        const nextContext = {
          ...context,
          messages: [...context.messages, history as unknown as PiMessage, followUp],
        } as PiContext;
        try {
          const inner = await streamFn(model, nextContext, streamOptions);
          if (!inner || typeof inner[Symbol.asyncIterator] !== 'function') {
            throw new Error('LLM stream function returned no stream');
          }
          for await (const event of inner) {
            if (event.type === 'done') return { done: event, aborted: false };
            if (event.type === 'error') {
              const aborted =
                event.reason === 'aborted' ||
                event.error.stopReason === 'aborted' ||
                signal?.aborted === true;
              return { error: event, aborted };
            }
          }
          return {
            thrown: new Error('LLM stream ended without a terminal event'),
            aborted: signal?.aborted === true,
          };
        } catch (error) {
          return { thrown: error, aborted: signal?.aborted === true };
        }
      };

      for (;;) {
        if (signal?.aborted) {
          pushAborted();
          return;
        }
        if (continuations >= maxContinuations) {
          finalize('length');
          return;
        }
        continuations += 1;
        const fullText = extractText(initialMessage) + appendedText;
        const outcome = await requestContinuation(fullText);
        if (outcome.aborted || signal?.aborted) {
          pushAborted(outcome.error);
          return;
        }
        if (!outcome.done) {
          const reason =
            outcome.error?.error.errorMessage ??
            (outcome.thrown instanceof Error ? outcome.thrown.message : 'continuation failed');
          notify({ type: 'failed', continuation: continuations, reason });
          finalize('length');
          return;
        }
        const part = outcome.done.message;
        const partText = extractText(part);
        appendedText += partText;
        mergedUsage = addUsage(mergedUsage, part.usage);
        notify({
          type: 'continued',
          continuation: continuations,
          appendedChars: partText.length,
        });

        if (outcome.done.reason === 'length' || part.stopReason === 'length') {
          if (continuations >= maxContinuations) {
            finalize('length');
            return;
          }
          continue;
        }

        const toolCalls = part.content.filter(
          (block): block is ToolCall => block.type === 'toolCall',
        );
        continuationToolCalls = toolCalls;
        const reason: ContinuationReason =
          toolCalls.length > 0 || outcome.done.reason === 'toolUse' || part.stopReason === 'toolUse'
            ? 'toolUse'
            : 'stop';
        finalize(reason);
        return;
      }
    };

    void run().catch((error: unknown) => {
      const message = terminalMessage(
        'error',
        error instanceof Error && error.message ? error.message : 'Length continuation failed.',
      );
      output.push({ type: 'error', reason: 'error', error: message });
    });

    return output as AssistantMessageEventStream;
  }) as StreamFn;
}
