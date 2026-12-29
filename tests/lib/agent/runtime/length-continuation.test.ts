import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEvent,
} from '@earendil-works/pi-ai';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import { markLengthToolCalls } from '@/lib/agent/runtime/length-stop';
import { withLengthContinuation } from '@/lib/agent/runtime/length-continuation';

function usage(input: number, output: number): AssistantMessage['usage'] {
  return {
    input,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: input + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function assistant(
  content: AssistantMessage['content'],
  stopReason: AssistantMessage['stopReason'] = 'stop',
  tokenUsage = usage(10, 20),
): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: 'unknown',
    provider: 'unknown',
    model: 'maic-connector',
    usage: tokenUsage,
    stopReason,
    timestamp: 1,
  };
}

function textMessage(
  text: string,
  stopReason: AssistantMessage['stopReason'] = 'stop',
  tokenUsage = usage(10, 20),
) {
  return assistant([{ type: 'text', text }], stopReason, tokenUsage);
}

function initialEvents(message: AssistantMessage): AssistantMessageEvent[] {
  const text = message.content
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('');
  return [
    { type: 'start', partial: message },
    { type: 'text_start', contentIndex: 0, partial: message },
    { type: 'text_delta', contentIndex: 0, delta: text, partial: message },
    { type: 'text_end', contentIndex: 0, content: text, partial: message },
    { type: 'done', reason: message.stopReason === 'length' ? 'length' : 'stop', message },
  ];
}

function doneEvent(
  message: AssistantMessage,
  reason?: 'stop' | 'length' | 'toolUse',
): AssistantMessageEvent[] {
  return [
    {
      type: 'done',
      reason:
        reason ??
        (message.stopReason === 'length'
          ? 'length'
          : message.stopReason === 'toolUse'
            ? 'toolUse'
            : 'stop'),
      message,
    },
  ];
}

function scripted(responses: AssistantMessageEvent[][]): {
  streamFn: StreamFn;
  contexts: Array<{ messages: unknown[] }>;
} {
  const queue = [...responses];
  const contexts: Array<{ messages: unknown[] }> = [];
  const streamFn = ((_model: unknown, context: { messages: unknown[] }) => {
    contexts.push(context);
    const stream = createAssistantMessageEventStream();
    const events = queue.shift() ?? [];
    queueMicrotask(() => {
      for (const event of events) stream.push(event);
    });
    return stream;
  }) as StreamFn;
  return { streamFn, contexts };
}

async function collect(streamFn: StreamFn) {
  const stream = await streamFn({} as never, { systemPrompt: 's', messages: [], tools: [] });
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return { events, message: await stream.result() };
}

describe('withLengthContinuation', () => {
  it('continues a truncated text reply and merges it into one message', async () => {
    const first = textMessage('Part one', 'length');
    const second = textMessage(' part two', 'stop', usage(5, 7));
    const { streamFn, contexts } = scripted([initialEvents(first), doneEvent(second)]);
    const observed: string[] = [];
    const wrapped = withLengthContinuation(streamFn, {
      maxContinuations: 2,
      onEvent: (event) => observed.push(event.type),
    });

    const { events, message } = await collect(wrapped);

    expect(contexts).toHaveLength(2);
    const continuationMessages = contexts[1]!.messages as Array<{ role: string; content: unknown }>;
    expect(continuationMessages.at(-2)).toMatchObject({
      role: 'assistant',
      content: [{ type: 'text', text: 'Part one' }],
    });
    expect(continuationMessages.at(-1)).toMatchObject({ role: 'user' });
    expect(
      String((continuationMessages.at(-1)!.content as Array<{ text: string }>)[0]!.text),
    ).toContain('Continue immediately');
    expect(message.stopReason).toBe('stop');
    expect(message.content).toEqual([{ type: 'text', text: 'Part one part two' }]);
    expect(message.usage).toMatchObject({ input: 15, output: 27, totalTokens: 42 });
    expect(observed).toEqual(['continued', 'completed']);
    const delta = events.find(
      (event) => event.type === 'text_delta' && event.delta === ' part two',
    );
    expect(delta?.type).toBe('text_delta');
    if (delta?.type === 'text_delta') {
      expect(delta.partial.content).toEqual([{ type: 'text', text: 'Part one part two' }]);
    }
    expect(events.at(-1)?.type).toBe('done');
    if (events.at(-1)?.type === 'done') {
      expect(events.at(-1)!.message.content).toEqual([{ type: 'text', text: 'Part one part two' }]);
    }
  });

  it('stops after maxContinuations and keeps the length stop reason', async () => {
    const { streamFn } = scripted([
      initialEvents(textMessage('a', 'length')),
      doneEvent(textMessage('b', 'length')),
      doneEvent(textMessage('c', 'length')),
    ]);
    const wrapped = withLengthContinuation(streamFn, { maxContinuations: 2 });
    const { events, message } = await collect(wrapped);
    expect(message.stopReason).toBe('length');
    expect(message.content).toEqual([{ type: 'text', text: 'abc' }]);
    expect(events.at(-1)?.type).toBe('done');
    if (events.at(-1)?.type === 'done') expect(events.at(-1)!.reason).toBe('length');
  });

  it('leaves replies untouched when continuation is disabled or no text exists', async () => {
    const first = textMessage('truncated', 'length');
    const disabled = scripted([initialEvents(first)]);
    const wrappedDisabled = withLengthContinuation(disabled.streamFn, { maxContinuations: 0 });
    const disabledResult = await collect(wrappedDisabled);
    expect(disabled.contexts).toHaveLength(1);
    expect(disabledResult.message).toBe(first);
    expect(disabledResult.message.stopReason).toBe('length');

    const empty = assistant([], 'length');
    const emptyScript = scripted([initialEvents(empty)]);
    const wrappedEmpty = withLengthContinuation(emptyScript.streamFn, { maxContinuations: 2 });
    const emptyResult = await collect(wrappedEmpty);
    expect(emptyScript.contexts).toHaveLength(1);
    expect(emptyResult.message.stopReason).toBe('length');
  });

  it('never continues a reply truncated inside a tool call', async () => {
    const truncated = textMessage('prefix', 'length');
    markLengthToolCalls(truncated, 1);
    const { streamFn, contexts } = scripted([initialEvents(truncated)]);
    const wrapped = withLengthContinuation(streamFn, { maxContinuations: 2 });
    const { message } = await collect(wrapped);
    expect(contexts).toHaveLength(1);
    expect(message.stopReason).toBe('length');
    expect(message.content).toEqual([{ type: 'text', text: 'prefix' }]);
  });

  it('accepts a tool call produced by the continuation and appends it to the merged message', async () => {
    const toolCall = {
      type: 'toolCall' as const,
      id: 'call-1',
      name: 'demo',
      arguments: { value: 1 },
    };
    const first = textMessage('code prefix', 'length');
    const continued = assistant(
      [{ type: 'text', text: ' and more' }, toolCall],
      'toolUse',
      usage(3, 4),
    );
    const { streamFn } = scripted([initialEvents(first), doneEvent(continued, 'toolUse')]);
    const wrapped = withLengthContinuation(streamFn, { maxContinuations: 1 });
    const { events, message } = await collect(wrapped);
    expect(message.stopReason).toBe('toolUse');
    expect(message.content).toEqual([{ type: 'text', text: 'code prefix and more' }, toolCall]);
    expect(events.some((event) => event.type === 'toolcall_end')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'toolUse' });
  });

  it('preserves the partial reply when a continuation request fails', async () => {
    const first = textMessage('partial answer', 'length');
    const failure = assistant([], 'error', usage(1, 0));
    failure.errorMessage = 'upstream failed';
    const { streamFn } = scripted([
      initialEvents(first),
      [
        { type: 'start', partial: failure },
        { type: 'error', reason: 'error', error: failure },
      ],
    ]);
    const observed: string[] = [];
    const wrapped = withLengthContinuation(streamFn, {
      maxContinuations: 2,
      onEvent: (event) => observed.push(`${event.type}:${event.reason ?? ''}`),
    });
    const { events, message } = await collect(wrapped);
    expect(message.stopReason).toBe('length');
    expect(message.content).toEqual([{ type: 'text', text: 'partial answer' }]);
    expect(events.some((event) => event.type === 'error')).toBe(false);
    expect(observed).toEqual(['failed:upstream failed', 'truncated:length']);
  });

  it('propagates an abort during a continuation request', async () => {
    const first = textMessage('partial answer', 'length');
    const aborted = assistant([], 'aborted', usage(1, 0));
    aborted.errorMessage = 'user cancelled';
    const { streamFn } = scripted([
      initialEvents(first),
      [{ type: 'error', reason: 'aborted', error: aborted }],
    ]);
    const wrapped = withLengthContinuation(streamFn, { maxContinuations: 2 });
    const { events, message } = await collect(wrapped);
    expect(message.stopReason).toBe('aborted');
    expect(events.at(-1)?.type).toBe('error');
  });

  it('finishes with stop when a continuation returns an empty stop reply', async () => {
    const first = textMessage('complete core', 'length');
    const empty = assistant([], 'stop', usage(1, 0));
    const { streamFn } = scripted([initialEvents(first), doneEvent(empty, 'stop')]);
    const wrapped = withLengthContinuation(streamFn, { maxContinuations: 2 });
    const { message } = await collect(wrapped);
    expect(message.stopReason).toBe('stop');
    expect(message.content).toEqual([{ type: 'text', text: 'complete core' }]);
  });
});
