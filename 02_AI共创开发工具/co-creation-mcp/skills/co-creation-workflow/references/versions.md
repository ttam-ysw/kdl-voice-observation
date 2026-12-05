# Selected-file snapshots and recovery

Local commits and their co-creation log follow [the Git workflow](git-versions.md). A selected-file snapshot saves additional working bytes separately.

Use when a meaningful checkpoint needs recoverable files or the user requests version inspection/recovery. This is selected-file preservation, not automatic archiving of every command or historical version.

## Save actual bytes

`record_version_snapshot` saves explicitly selected `sourceRefs`, `designRefs` and `evidenceRefs`, a label, goal/iteration association and available Git metadata. Omitted `goalId` selects the current goal; use explicit `goalId:null` for independent project-level maintenance. Do not advance a product goal to register plugin maintenance.

Choose files that substantiate the promised recovery scope and include required supporting files where appropriate. List omitted dependencies. A commit ID alone is a reference, not an archived repository; selected bytes from a dirty worktree must not be described as exactly matching that commit. Preserve original versions when available and link actual snapshots/commits to historical goals. Never present today's files as a missing older version.

Snapshots live under `snapshots/` in the existing `共创/` or `.co-creation/` directory; registrations retain manifest hashes through the normal revision and event chain. The plugin does not commit, reset, push or rewrite Git. Limits are 2,000 selected files and 128 MiB per snapshot. Do not collect keys, original audio, rosters, classroom ledgers or business databases. Existing independent backups and historical evidence stay in their original locations unless separately authorized otherwise.

## Verify before claiming recoverability

`get_version_snapshots(verify=true)` verifies both the registered manifest and saved bytes. Only `SELECTED_FILES_RECOVERABLE` supports a selected-file recovery claim; `NOT_VERIFIED` or `CORRUPT_OR_MISSING` does not. State the `SELECTED_FILES_ONLY` coverage and remaining dependency/data gaps. A snapshot cannot retroactively recover missing history or establish user acceptance.

Snapshot creation/verification adds no human gate. Missing omitted dependencies are disclosed limits, not a reason to pause unrelated authorized work or request a new approval.

## Restore without overwriting existing work

For an authorized restoration, `restore_version_snapshot` verifies the registered snapshot and restores into a brand-new directory outside the source project. Existing destinations, redirected paths and damaged snapshots are rejected. It preserves current source files, workflow state and Git; do not work around the checks by deleting a destination or rewriting history.

The receipt covers only selected files. Recovery does not migrate project identity, restore credentials/runtime data, reconstruct complete Git history or guarantee a runnable application. Never copy `.co-creation/` or `共创/` to manufacture a new identity. Independent backup remains necessary for excluded materials.

## Local maintenance CLI

Plugin-root `scripts/traceability.mjs` supports `versions`, `snapshot` and `restore`, always with absolute `--project-root` and the same project/revision checks. Write payloads use JSON `--input` files; explicit `--project-id` and current `--expected-revision` can be supplied. Inspect the intended snapshot and recovery scope before writing the new destination. The CLI does not grant extra authorization or change acceptance policy.
