# Current context and historical reads

Use this reference for partial working context, cache refresh or an explicit historical question. Normal status consultation needs only `get_workflow_state(detail="summary")`; it does not require a goal or progress write.

## Working context

`get_workflow_state(detail="working")` selects the active goal unless `goalId` explicitly selects a saved goal. `detail="full"` is a compatibility alias with the same bounded behavior, not an all-history export. Check `selectedGoalId` and `activeGoalId` when inspecting an older goal.

Working context includes current scope, exclusions, completion criteria, authorization, design references, selected plan, every saved feedback entry for the selected goal and effective user decisions at project/selected-goal scope. `contextComplete=true` guarantees those feedback entries are included in this working response or in the retained complete context on a cache hit; oversized feedback requires the supplied `pendingReads`. No separate feedback query is required just to complete a successful working read. Feedback has no automatic supersession rule: all saved feedback remains relevant unless its resolution or replacement is established. Do not assume the latest feedback cancels earlier constraints. The latest progress entry is only a checkpoint preview, not a complete unresolved-issue inventory; inspect `progress` and resolution evidence when earlier issues matter.

Historical definitions, signed gate bodies, old progress entries and snapshots are omitted from working context; their saved bytes remain unchanged. The active design's `baselineRefUsed` may differ from a historical project-level baseline approval; use applicable current decisions and project rules rather than treating the older pointer as a new mandate.

`contextComplete=false` means some required content is deferred. Follow every `pendingReads` request and its continuations before dependent implementation. Metadata, counts and short summaries do not replace missing original content. `maxChars` budgets record content (default 48,000; permitted 1,000–64,000); metadata and continuation instructions add overhead. It is not a strict total transport-size or token guarantee.

Only reuse `knownContextHash` after the working requirements are complete and still present in context. A returned `reusableContextHash=null` forbids caching that partial response. After all deferred content is assembled and verified at one revision, the original `contextHash` can identify that complete context. If a record/cursor reports changed state, restart the relevant read and refresh context. A cache hit may return `contextComplete=true` without repeating `pendingReads` or requirement bodies; this relies on actually retaining the prior complete content. After context loss, read working context without the old hash. An ordinary verification revision alone need not invalidate requirements.

## One scoped history tool

`get_decision_index` now returns `recordsPage`, not an automatic complete index. Supply the current `projectRoot` and `projectId` on every request. Default `scope="current"` means the selected/current goal; relevant project-wide decisions remain included. Use `goalId` for a specific saved goal, or explicitly set `scope="project"` for all goals. Do not combine a `goalId` with project-wide scope.

| `view` | Records returned |
|---|---|
| `effective` (default) | Effective user decisions for the selected scope; no superseded records or AI proposals |
| `decisions` | Recorded user decisions and AI proposals, including supersession/source details |
| `human_decisions` | Original saved human gate records, including signatures |
| `progress` | Saved progress entries; check resolution evidence before treating old issues as resolved |
| `git_versions` | Local baseline and change commits for the selected goal, or all entries including independent maintenance with project scope |
| `feedback` | Saved feedback; newer feedback does not automatically replace older entries |
| `definitions` | Saved definition revisions |
| `events` | Original matching audit events; project-wide events are included |
| `goals` | Saved goal objects for the selected scope |
| `context` | Current `goal`/`plan` projections for one selected goal; not the complete historical goal object |
| `plan` | Plan records; use `scope="project"` for the complete project roadmap |
| `candidates` | Candidate records; use `scope="project"` for project candidates |

Use `decisions` for an old requirement, `human_decisions` for actual acceptance and `definitions` for an old goal definition. Do not infer missing historical content from a current `context` projection. Plans and candidates are not authorization to execute them.

## Pages and exact fragments

Default `limit` is 20, with range 1–100. Inspect `recordsPage.total`, `items`, `complete` and `nextRead`/`nextCursor`. Each item contains either its original `record`, or a `recordRef` with size, hash and `readRequest`. Follow `nextRead` unchanged after checking project/goal scope. Cursors bind project, goal, view and revision; they cannot be reused across those boundaries.

For a long item, call its supplied `readRequest`. It uses `recordId`, `offset`, `maxChars` and `expectedSha256`; a record read cannot also use a page cursor. `recordContent.content` is an exact slice of serialized JSON, not a summary. Concatenate fragments in offset order, follow `nextRead` until complete, compute SHA-256 over the UTF-8 joined string and compare to `sha256`, then parse the JSON. Offsets are JavaScript string positions, not UTF-8 byte offsets; following returned requests avoids manual conversion. Check each fragment's identity, hash and revision. A completed page with `recordRef` items still requires those fragments for a complete read.

Do not report a historical query as exhaustive until every requested page and fragment is read. For a limited question, read only the relevant record and state that scope.

## Optional exports and local compatibility

JSON is default. Only `format="markdown"` returns Markdown for the selected page; it is not a complete project export unless the caller explicitly assembles the requested scope. Link validation is opt-in with `validateLinks=true`; it checks local sources/artifacts without fetching chat messages or remote content. Broken links do not justify deleting historical records.

The source-side CLI retains its older complete decision-index export for explicit local audit/export, not normal conversational reading. See [records.md](records.md) for generated output and source attribution. Reads leave goal policies, revisions, event hashes and signed history unchanged.
