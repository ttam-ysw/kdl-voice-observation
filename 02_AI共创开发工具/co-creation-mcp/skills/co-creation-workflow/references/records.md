# Plans, progress, sourced decisions and original materials

Use when authorized work changes a plan, decision or meaningful stage. A consultation or status read alone needs no entry. Record facts at their proper source instead of copying changing status into several documents.

## Plans and meaningful progress

Maintain the selected architecture, module ownership, contract/component entrypoints, dependency-version authority and required checks in one stable project guidance source. Entry READMEs and agent instructions should link to it. Keep live iteration numbers and test results in current status/reports instead of duplicating them as timeless facts. On an authorized stack change, preserve the original decision and explicit replacement relationship; label old implementation guides and rollback entries as historical without rewriting frozen evidence.

Store the ordered project plan through `record_progress(projectPlan=...)`: purpose, outcome-sized milestones, dependencies and completion criteria. Preserve unrelated milestones. Each goal covers a usable capability; design, implementation, testing and related corrections are internal checkpoints. A proposed roadmap does not authorize execution.

Record completed work, current work, unresolved issues and next steps after a coherent batch, actual decision, blocker, delivery or handoff, never per shell command/file. Cite actual decision sources and distinguish AI proposals. For independent maintenance, use its established maintenance log rather than attaching it to an unrelated product goal. Resume from the selected plan/latest progress using [reading-state.md](reading-state.md), not a complete historical dump.

Follow the existing document structure. New projects use `共创/` for an index and optional goal notes with [the template](../templates/development-log-template.md), alongside state, backup and evidence. Do not introduce duplicate root logs. Existing projects preserve their paths: KDL uses `AI共创开发日志.md`, `项目当前状态.md`, goal logs and reports, with authoritative state in `.co-creation/`. Plugin changes do not authorize moving records or rewriting frozen history.

Keep narrative only for details not represented adequately in structured records: purpose/criteria, design intent, implementation/change summary, files/modules, evidence/limits, iteration/version and remaining issues. Do not paste commands, full workflow JSON or entire chats. Stable explanatory documents and original sketches remain references. Technical delivery and actual human acceptance retain distinct labels.

The plugin-root `scripts/render-workflow-summary.mjs --project-root <absolute-root>` prints a derived compact snapshot without writing state or logs. It is not another manually maintained source. Mode activation alone does not require rewriting logs.

## Sourced decisions and supersession

`record_decision` appends to `project.decisionRecords` through the revision transaction. Supply short `summary`, complete literal `userMessage`, real `source: { type, ref, line? }`, `scope: { type: "PROJECT" }` or `{ type: "GOAL", goalId }`, actual `artifactRefs` and explicit `supersedes` IDs. Preserve whitespace and wording in the original quote. A chat reference identifies the actual user message; a document source points to the actual file. These agent-entered claims cannot independently prove authorship and are not signed human acceptance.

Use `kind="USER_DECISION"` with source type `USER_MESSAGE` or `DOCUMENT` for actual requirements. AI ideas use `kind="AI_PROPOSAL"` and an AI source. Never label a proposal, paraphrase or suggested roadmap as user authorization.

Replacement requires the same project, scope and kind. An already replaced record cannot receive a competing replacement; use the current replacement for the next change. Missing IDs, repeated targets, cross-scope replacements and cycles are rejected. Append scoped replacement records; never modify old records or signatures. Changing requirements invalidates relevant context but does not accept a goal, promote a baseline or migrate policy. Old states without `decisionRecords` remain valid and are not backfilled automatically.

Use [reading-state.md](reading-state.md) for default effective decisions, explicit superseded/proposal history, signed acceptance records, paging and link checks. Broken links are reported without removing original records. Keep rich explanation and originals in their established locations; navigation should link to that source.

## Sketches and generated documents

Preserve sketches unmodified. Reference existing project files; otherwise, when authorized, copy the original with a unique filename and original extension into `共创/assets/` or the existing design-assets folder. Retain the original name/source in the index. Do not claim an attachment is archived before its bytes exist locally. Ask for reattachment only when essential material is unavailable.

Generated exports belong in clearly labeled generated files, never over manual indexes or notes. MCP `format="markdown"` exports the selected page only. The plugin-root CLI `scripts/traceability.mjs decision-index --project-root <absolute-root>` retains the complete legacy decision-index export for an explicit audit/export, not everyday context reading. No output path means no document write. `--output <absolute .md>` creates a new file or updates one bearing the recognized plugin-generated marker; manual files are rejected. A paged MCP export does not automatically carry that CLI marker.

For authorized local maintenance, the same CLI supports `record-decision` using a JSON `--input` file and project/revision checks. It does not supply business authorization. Snapshot/restore operations are documented once in [versions.md](versions.md).
