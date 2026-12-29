import { randomUUID } from 'node:crypto';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { getToolContract } from '@/lib/agent/runtime/tool-contract';

const Operation = Type.Object({
  id: Type.String({ maxLength: 64, minLength: 1 }),
  tool: Type.String({ maxLength: 128 }),
  startedAt: Type.Number(),
  state: Type.Union([Type.Literal('pending'), Type.Literal('returned'), Type.Literal('error')]),
  commandId: Type.Optional(Type.String({ maxLength: 128 })),
  worktreeId: Type.Optional(Type.String({ maxLength: 128 })),
}, { additionalProperties: false });

export type TaskOperation = Static<typeof Operation>;
export type OperationCheckpoint = (operation: TaskOperation) => Promise<void>;

// Never persist arguments, tool output or arbitrary fields supplied by a tool.
export function readOperations(value: unknown): TaskOperation[] {
  if (value === undefined) return [];
  if (Array.isArray(value) && value.every((entry) => Value.Check(Operation, entry))) {
    return value;
  }
  // An unreadable record must not turn into permission for automatic replay.
  return [{ id: 'unknown', tool: 'unknown', startedAt: 0, state: 'pending' }];
}

export function checkpointTool(
  tool: AgentTool,
  checkpoint: OperationCheckpoint,
  worktreeId?: string,
): AgentTool {
  if (getToolContract(tool).readOnly) return tool;
  return {
    ...tool,
    async execute(callId, params, signal, onUpdate) {
      signal?.throwIfAborted();
      const operation: TaskOperation = {
        id: randomUUID(),
        tool: tool.name,
        startedAt: Date.now(),
        state: 'pending',
        worktreeId,
      };
      const command = tool as AgentTool & { recoveryCommandId?: (id: string) => string };
      if (tool.name === 'sandbox_run' && command.recoveryCommandId) {
        operation.commandId = command.recoveryCommandId(callId);
      }
      await checkpoint(operation);
      signal?.throwIfAborted();
      // A thrown error can occur after dispatch. Leave the pending record intact.
      const result = await tool.execute(callId, params, signal, onUpdate);
      const details = result.details as { taskId?: unknown } | undefined;
      const taskId = details?.taskId;
      if (tool.name === 'local_terminal' && typeof taskId === 'string' && taskId.length <= 128) {
        operation.commandId = taskId;
      }
      operation.state = 'isError' in result && result.isError ? 'error' : 'returned';
      await checkpoint(operation);
      return result;
    },
  };
}
