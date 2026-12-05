---
name: co-creation-workflow
description: Manage explicitly enabled software-project co-creation through current requirements, project plans, local Git commits and version logs, verification and selected-file recovery. Preserve saved goal policies and historical evidence.
---

# Co-Creation Workflow

## Scope and authority

Ordinary app work is autonomous unless co-creation is explicitly enabled. Exiting preserves history; disabling a plugin does not change project mode. Follow the user's current authorization and applicable project rules. Saved plans, stage labels and suggested next actions do not authorize additional work. A planning discussion stays planning even if the saved stage says IMPLEMENTING.

This is the single co-creation workflow; do not load the retired web-app-co-creation rules. Do not inherit another project's product constraints. Isolated maintenance, including plugin maintenance, does not advance an unrelated product/M goal. Do not modify the separate task-model-router.

## Read only what this task needs

- Resolve the intended project from the workspace/user context. If several roots are plausible, clarify before initializing. Pass its absolute `projectRoot` on every MCP call. First call `get_workflow_state`, verify returned `project.root`, and use that `project.id`; never reuse another project's revision or contextHash.
- New projects initialize `共创/` on first project read. Existing `共创/` or `.co-creation/` stays in place with its identity. Both folders, copied/moved state or mismatched identity require resolution, never automatic replacement. Plugin installation alone does not initialize projects. Tools without `projectRoot` belong to an old fixed-project session; load the updated tools in a new chat before using another project.
- Status questions and ordinary consultation use `detail="summary"`; they do not create a goal, progress entry or gate. When work or discussion depends on saved requirements, use `detail="working"` (legacy `full` is an alias). It may be the first call; no preceding summary is required. Reading requirements does not authorize implementation. It selects the current goal and effective project/goal decisions, not all historical goals.
- Before dependent implementation, check `contextComplete`. If false, read [reading-state.md](references/reading-state.md) and finish `pendingReads`, including pages and exact JSON fragments. Do not treat partial requirements as complete or cache them. Pass `knownContextHash` only after complete reading while that context is still available; refresh after context loss or a changed hash.
- Every write uses the latest successful read/write revision. Refresh after conflicts. Historical questions use the scoped, paginated queries in the reading reference; do not fetch the entire project history to continue routine work.

## Follow the project's current technical direction

Before dependent product work, read applicable `AGENTS.md`, its linked current architecture/long-term development guidance, and the relevant effective decisions. Use explicit supersession and current user instructions to resolve older plans; a dated snapshot, old memory or retained compatibility entry is not today's development default. Independent documentation/plugin maintenance needs only its affected guidance, not an unrelated product's full requirements.

Locate the actual target module, entrypoint, shared components, contracts and prescribed checks. Verify dependency versions against that project's manifests and lockfiles. Continue within its selected stack and ownership boundaries; "current/latest stack" does not authorize dependency upgrades, another frontend, framework migration or production activation. Keep compatibility/rollback code and historical evidence as required. Resolve a material unresolved conflict with the user while continuing independent work; do not add a confirmation step when the current direction is already established.

Keep product-specific choices in the project's own guidance. This reusable skill does not prescribe one framework or migrate the plugin, analysis service or another branch with the product. For UI adaptation, follow [ui-design.md](references/ui-design.md); historical visual resources must be integrated into the current component/runtime architecture.

## Continuous work and truthful records

Organize a goal around a complete feature, user journey or coherent delivery. Design, implementation, tests and related repairs are steps within it. Split for independent outcomes, authorization boundaries or dependencies, not per file or command. Continue already authorized work without repeated confirmation.

For an authorized code change, follow [local Git versions](references/git-versions.md). Before editing, establish the actual starting revision for the code in scope. After each independently tested change, make the local commit with the host's Git command, verify the committed diff and call `record_git_version` with its full hash and the checks that passed. These are actions for Codex to perform, including during plugin maintenance. Use the host's normal Git permissions; resolve a missed log write against the same commit.

New v4 goals have no fixed human gates. Select the reference from returned `workflow.currentGoal.gatePolicy.version`; existing goals/drafts keep their saved policy, and missing versions remain legacy. Do not migrate, merge or relabel history automatically. Technical delivery is DELIVERED, not ACCEPTED. Record progress and evidence after meaningful batches, decisions, blockers or handoffs, not each edit.

Keep literal user decisions, their real sources and explicit supersession separate from AI proposals. Never rewrite original records, signatures or old versions. Preserve original sketches; a reference or Git commit alone is not a saved copy. Use these references only when relevant:

| Task | Read |
|---|---|
| Define, implement, revise or deliver a v4 goal | [v4-workflow.md](references/v4-workflow.md) |
| Implement, revise or deliver a saved v1–v3 goal or draft | [legacy-goals.md](references/legacy-goals.md) |
| Complete partial context or query historical records | [reading-state.md](references/reading-state.md) |
| Maintain plans, logs, sourced decisions or original sketches | [records.md](references/records.md) |
| Save a local code baseline or tested change, find or undo one change | [git-versions.md](references/git-versions.md) |
| Save, verify or restore selected files | [versions.md](references/versions.md) |
| Design or revise UI structure, hierarchy or visual consistency | [ui-design.md](references/ui-design.md); scale the work to the affected task/pages |
| Implement UI using this project's bound resources | [ui-resources.md](references/ui-resources.md); skip for UI0/status |

For UI work, establish page responsibilities, operation ownership/state rules and the project's existing visual style before choosing resources. Adapt suitable resources to that design, then inspect actual rendering and relevant pages together. This is internal design work within the authorized outcome, not a new goal, mandatory artifact or approval gate. Resource availability and matching hashes do not establish design quality or user acceptance.

## Evidence and optional acceptance

Show usable results and limitations directly. Only an explicit request for the particular acceptance page permits `request_gate`, with actual words in `pageRequest`; expired pages follow the same rule. “Continue”, a workflow change or permission for another stage is insufficient. Only a submitted human decision is acceptance; never simulate it through chat or state edits. A v4 pending page does not lock modification.

Use fictitious test data. Mock/UI checks do not prove backend, recording, persistence, hardware or deployment; report those limits accurately. The plugin is development infrastructure and must not process classroom audio or ledgers. Deletion, uploads, charges, publication and permissions retain their actual authorization boundaries; continue independent authorized work when one part lacks required information or permission.
