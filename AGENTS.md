# AGENTS.md

This project uses Roo Code with custom rules stored in `.roo/rules/`. Read these files for initial context:

- **[workspace-rules.md](.roo/rules/workspace-rules.md)** - CLI usage, workspace navigation, memory bank and codebase mapping conventions
- **[memory-bank.md](.roo/rules/memory-bank.md)** - How to use the Memory Bank system for project context
- **[implementation-plans.md](.roo/rules/implementation-plans.md)** - Creating and managing implementation plans (manual plans only, not GSD)
- **[gsd-validation-notes.md](.roo/rules/gsd-validation-notes.md)** - Notes on GSD frontmatter validation quirks

## Conventions (MUST follow)

- **Stale index protocol:** If any GitNexus tool warns the index is stale or degraded (e.g. "FTS indexes missing — keyword search degraded", empty/unexpected query results), run `npx gitnexus analyze` in that repo's root first — use `npx gitnexus analyze --force` if the warning persists (this CLI build has no `--repair-fts` flag). Then **re-run the same GitNexus query** and confirm the warning is gone and results are sane before proceeding. Never continue a task on the back of degraded GitNexus results.

## Testing

This project has a comprehensive test framework. See [`docs/TESTING.md`](docs/TESTING.md) for the full strategy, run commands, and architecture decisions.

Quick start:
- `npm test` — Run all unit + integration tests
- `npx jest --selectProjects unit --testPathPatterns migrations` — Migration tests only
- See [`docs/future-work.md`](docs/future-work.md) for known gaps

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **harmony-ai-app** (16767 symbols, 36883 relationships, 738 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/harmony-ai-app/context` | Codebase overview, check index freshness |
| `gitnexus://repo/harmony-ai-app/clusters` | All functional areas |
| `gitnexus://repo/harmony-ai-app/processes` | All execution flows |
| `gitnexus://repo/harmony-ai-app/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
