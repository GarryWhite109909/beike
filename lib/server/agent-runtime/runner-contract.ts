import type { AgentTool } from '@earendil-works/pi-agent-core';
import { courseSystemPrompt, DSL_TOOLS_PROMPT } from './course-tools';
export {
  normalizeLocalExecutionResult,
  normalizeSandboxExecutionResult,
  type ExecutionRequest,
  type ExecutionResult,
  type ExecutionRoute,
  type ExecutionStatus,
  type ExecutionLimits,
  type ExecutionIsolation,
  type ExecutorCapabilities,
  type Executor,
  type NetworkPolicy,
} from './execution-contract';
export {
  ExecutorRegistry,
  ExecutorSelectionError,
  builtinExecutorInventory,
  type BuiltinExecutorInventoryOptions,
  type ExecutorDescriptor,
  type ExecutorSecurity,
  type ExecutorSelectionRequest,
} from './executor-registry';
export {
  getToolContract,
  defineToolContract,
  normalizeToolContract,
  normalizeTools,
  type ToolContract,
  type ToolPermissionBroker,
  type ToolPermissionRequest,
  type ToolPermissionResult,
  type ToolSideEffectScope,
  type ToolRiskLevel,
  type ToolPermissionDecision,
  type ToolContractOverrides,
} from '@/lib/agent/runtime/tool-contract';
export {
  EXECUTION_PROFILES,
  evaluateProfileConstraint,
  executionProfilePromptBlock,
  resolveExecutionProfile,
  type ExecutionProfile,
  type ExecutionProfileId,
  type ProfileConstraintResult,
} from '@/lib/agent/runtime/execution-profile';
export {
  createAllowAllPermissionBroker,
  createDenyPermissionBroker,
  createPermissionBroker,
  createSessionPermissionGrants,
  type PermissionBrokerOptions,
  type PermissionDecisionRecord,
  type PermissionRule,
  type PermissionRuleDecision,
  type SessionPermissionGrants,
} from '@/lib/agent/runtime/permission-broker';
export {
  createWorkspaceArtifactStore,
  applyToolResultBudget,
  type ApplyToolResultBudgetOptions,
  type BudgetedToolResult,
  type ToolArtifactRecord,
  type ToolArtifactSink,
  type ToolArtifactWrite,
  type WorkspaceArtifactStoreOptions,
} from '@/lib/agent/runtime/tool-result-budget';
export {
  assembleCapabilityRuntime,
  resolveRunnerCapabilities,
  createCapabilityMap,
  isCapabilityTool,
  type CapabilityRequirement,
  type CapabilityDependentTool,
  type ResolvedCapabilityMap,
  type AssembleCapabilityRuntimeOptions,
  type AssembledCapabilityRuntime,
} from './capability-tools';

type PromptBlocks = Parameters<typeof courseSystemPrompt>[0];

/** Pure runner assembly seam: tests can pin the exact registered name set. */
export function assembleRunnerTools(
  ...groups: ReadonlyArray<ReadonlyArray<AgentTool>>
): AgentTool[] {
  return groups.flat();
}

/** Full prompt for classroom and presentation workflows. */
export function buildRunnerCoursePrompt(blocks: Omit<PromptBlocks, 'dslTools'>): string {
  return courseSystemPrompt({ ...blocks, dslTools: DSL_TOOLS_PROMPT });
}

// The tool catalog stays discoverable. Load document instructions only when
// the current turn actually enters a document workflow.
export function buildWorkPrompt(
  blocks: Omit<PromptBlocks, 'dslTools'>,
  documentWorkflow: boolean,
  preparation = false,
) {
  const scope = preparation
    ? 'Lesson preparation is enabled for this turn. Use the selected planning skill or read lesson-coach if available. Honor the requested scope. A plan does not authorize building a classroom.'
    : 'Lesson preparation is inactive for this turn. Ignore prior planning workflows. Answer the current task directly, including explicit writing or tutoring requests. Do not turn research, explanations, attachments or edits into unsolicited teaching materials.';
  if (documentWorkflow) return buildRunnerCoursePrompt(blocks) + '\n' + scope;
  const {
    availableSkills,
    search,
    imageSearch,
    terminal,
    sandbox,
    noTerminal,
    codingTools,
    mcp,
    market,
    unavailableCapabilities,
    image,
    video,
    fetch,
    untrustedContent,
    materials,
  } = blocks;
  return (
    courseSystemPrompt({
      availableSkills,
      search,
      imageSearch,
      terminal,
      sandbox,
      noTerminal,
      codingTools,
      mcp,
      market,
      unavailableCapabilities,
      image,
      video,
      fetch,
      untrustedContent,
      materials,
    }) +
    '\n' +
    scope
  );
}

export function usesDocumentWorkflow(name: string) {
  return [
    'stage-design',
    'stage-dsl',
    'ppt-workflow',
    'pptx-import',
    'pro-editing',
    'slide-dsl',
  ].includes(name);
}

/**
 * The workspace is the durable authoring surface for complex interactive work.
 * Keep this instruction in the host-state tail so it can change with the
 * current intent without invalidating the stable system prompt prefix.
 */
export function workspaceFirstEngineeringGuidance(input: {
  workspaceAvailable: boolean;
  intentNames: readonly string[];
  documentWorkflow: boolean;
  request: string;
}): string {
  if (!input.workspaceAvailable) return '';
  if (
    !input.intentNames.some((name) => name === 'interactive-lab' || name === 'interactive-inquiry')
  ) {
    return '';
  }

  // A caller can explicitly ask for a small template or a quick page. Preserve
  // that fast path while making the default for models, simulations and rich
  // interactions the inspectable workspace loop.
  const asksForFastPath =
    /(?:简单|快速|模板|单页|一页|示意图|demo|mockup|只要页面|只做一个页面)/i.test(input.request);
  if (asksForFastPath) return '';

  const commit = input.documentWorkflow
    ? 'then commit the verified workspace project with generate_scene'
    : 'then publish the verified project with publish_file';
  return [
    '<workspace-first-engineering>',
    'This request asks for an interactive or simulation deliverable, and workspace draft verification is available.',
    'Use the workspace as the primary authoring surface when the result depicts a real object or needs multiple source parts, generated assets, numerical state, 3D behavior, responsive layout, offline requirements, or more than one repair pass.',
    'Before modelling a real object, use image_search with several complementary queries (overall form, cutaway or interior, labelled detail, another angle), compare the attached images, and record the structural facts they establish.',
    'Save sources with workspace_file, then call workspace_file action=verify with checks and, for 3D, modelCheck. When the model supports vision, the receipt attaches screenshots: inspect silhouette, proportions, materials, labels and occlusion, edit the failing part, and verify again with the same checks. Automated checks alone are not visual acceptance.',
    `Repair concrete failures, re-verify the same criteria, ${commit}.`,
    'Use direct generate_scene only for a genuinely small one-page or template result. A generated page response is not evidence that the interaction or appearance works.',
    '</workspace-first-engineering>',
  ].join('\n');
}

/** One routing table for the model-facing work surfaces. */
export const canonicalWorkSurfacePrompt = [
  '## Canonical work surfaces',
  'Choose one work surface for each artifact and keep using it through verification.',
  '- workspace_file is the standalone deliverable surface. Use it for independent HTML, 3D demos and files that will be previewed or published in the conversation.',
  '- fs_* is the real project workspace. Use it for an attached desktop project or sandbox project, together with local_terminal/sandbox_run and browser.',
  '- local_terminal and sandbox_run execute code. They are execution routes, not file-authoring systems. Read or edit through the workspace surface first and verify the exit code.',
  '- browser is the visual surface. Use inline HTML, a workspace file or localhost. Read screenshots, console errors and visible text before claiming success.',
  '- task is for independent delegated work. task_list and task_output are the only task status lookup path. Do not create duplicate children after a restart or compaction.',
  'Do not copy an artifact between workspace_file, a local terminal folder and a project sandbox unless the user explicitly asks for that transfer. When a route is unavailable, state the limitation and stay on the available route.',
].join('\n');
