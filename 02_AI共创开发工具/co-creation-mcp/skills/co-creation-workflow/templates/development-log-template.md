# AI共创开发日志

Navigation index, not another workflow database. Preserve source decisions and reference evidence.

## Project

- Goal, users and constraints:
- Existing design system and version convention:
- Live state: `共创/workflow.json` (existing projects keep their actual directory)
- Project roadmap: `project.plan` in live state; use outcome-sized milestones, not separate design/build/test goals.
- Latest progress and next steps: current goal's `progressLog`; render the derived summary instead of duplicating changing status here.
- Effective requirements and source history: `project.decisionRecords`; link to the separate generated decision index instead of maintaining another authoritative table.
- Local code versions: `get_decision_index(view="git_versions", scope="project")` lists the starting and tested commits with their goal, description and verification.
- Version recovery: registered `project.versionSnapshots`, saved bytes under the existing workflow directory's `snapshots/`; state the selected-file coverage and omitted dependencies.

## Decisions and design inputs

| Date | Structured decision ID and scope | Source/original sketch/detail reference | Supersedes |
|---|---|---|---|

## Goals and evidence

| Goal | Record/report | Implementation changes and registered snapshot | Verification and recovery limitations |
|---|---|---|---|

Keep AI proposals separate from user decisions. Acceptance comes from the saved workflow, not a hand-maintained table.

Record the full user quote/source in `record_decision`; an AI-entered record is not signed acceptance. At meaningful delivery checkpoints select actual source, design and evidence files for `record_version_snapshot`. Verify saved bytes before claiming selected-file recovery; never claim missing old versions were recovered. Detailed manual notes stay in place and generated indexes do not overwrite this document.
