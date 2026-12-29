# Agent headless evaluation

A no-UI evaluation entry for 知序's coding-agent base. It reuses the production
kernel (`buildAgent` / `runNativeChild`), workspace file / language / git / verify
tools, `todo_write`, `run_code` (PTC), and `task` subagents, while avoiding the
Next server, PostgreSQL session store, and desktop confirmation dialogs.

## Usage

```bash
EVAL_MODEL=<provider:model> pnpm eval:agent-headless --suite eval/agent-headless/example-suite.json --runs 3
pnpm eval:agent-headless --suite <suite.json> --model <provider:model> --only <task-id> --out <dir>
```

Each attempt copies `seedDir` into a fresh workspace, runs the task prompt with
fixed tool permissions and budgets, then runs every `verify` command. Results are
written to `runs/<task>/<run>/result.json`; the directory also contains
`summary.json` and `report.md`.
Each result records provider-reported input/output/cache tokens and cost, plus
tool error counts. The report aggregates cache reads, cache writes, average cost
and tool failures per task. Providers that omit cache or cost fields are recorded
as zero so comparisons make missing telemetry visible.

## Suite format

```json
{
  "name": "my-suite",
  "tasks": [
    {
      "id": "fix-sum",
      "prompt": "Fix math.mjs so node verify.mjs passes.",
      "seedDir": "fixtures/fix-sum",
      "verify": [{ "command": "node verify.mjs", "timeoutMs": 120000 }],
      "timeoutMs": 300000,
      "maxProviderTransports": 30
    }
  ]
}
```

- `seedDir` is resolved relative to the suite file.
- `verify` commands run after the agent stops; a failed check (nonzero exit or
  timeout) fails the attempt.
- `timeoutMs` (default 600000) bounds one attempt; `maxProviderTransports`
  (default 120) bounds model requests.
- The harness shell tool is PowerShell on Windows and `/bin/sh` on POSIX. It is
  eval-only and is not an OS sandbox; do not run untrusted tasks with it.

The production runner still adds durable sessions, compaction, prompt layering,
skills, and teaching tools; this entry is the reproducible base-layer benchmark
that should be paired with same-model runs of the full product before claiming
end-to-end parity.
