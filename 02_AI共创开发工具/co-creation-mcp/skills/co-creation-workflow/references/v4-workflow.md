# v4 goals: plan, implement and verify continuously

Use only for new v4 goals or saved goals already using v4. Saved legacy goals use [legacy-goals.md](legacy-goals.md); reading or restarting does not migrate them.

## Define and continue an authorized outcome

`define_goal` records actual scope authorization in `authorization.userMessage` and starts IMPLEMENTING. All UI levels have zero fixed human gates. Do not ask for another confirmation when authorization is clear. This agent-entered record is not signed human acceptance. A roadmap or suggested next step does not authorize its execution, and a stored implementation stage does not override a current planning-only instruction.

Use UI0 for backend/CLI or other non-UI goals. UI level determines verification depth. Design, implement, integrate, test and repair within one outcome-sized goal. Neither a separate text design, mock Demo nor design-review registration is required before ordinary work. Prototype when useful. The structured plan and meaningful progress batches follow [records.md](records.md).

For affected UI, use [ui-design.md](ui-design.md) to establish task structure and existing style before selecting resources, then verify actual rendering and relevant cross-page consistency. Keep meaningful design choices and their evidence in the existing plan/progress/design references, sized to the change; this introduces no additional stage or acceptance requirement.

## Verification and delivery

Run checks locally, then register `record_verification(verifications=[...])` per useful stage: 1–30 checks, one atomic transaction, retaining each check's evidence. Passing v4 checks need `dependencyRefs` for actual tested files. UI checks may target the working product without a separate mock Demo. If UI0 has no specific requirements, use an evidence-backed CUSTOM check with `customType`.

Registered mock Demos must use fictitious data and shared product components/tokens, with no real API, secrets, microphone or external requests. Actual product functionality requires its own evidence and applicable authorization. Mock/UI success does not prove backend, recording, persistence, device or deployment success. `PERSISTENCE` requires actual browser storage behavior; in-memory mocks or emulation cannot stand in for it. Never present browser device emulation as Android/iPhone hardware evidence.

Repair failures and disclose remaining limits. Missing checks do not stop independent work, but prevent claims of technical completion or formal acceptance. Register deliverable files with `deliveryRefs`; `record_progress(action="COMPLETE")` checks required evidence and current hashes, then marks DELIVERED rather than ACCEPTED. Continue to another already authorized outcome without compulsory acceptance. A meaningful version checkpoint can preserve selected files using [versions.md](versions.md).

## Revision and feedback

Use `record_progress(action="REVISE")` before changing delivered/tested work; keep the current goal ID and record one coherent correction batch. A pending acceptance page or delivered/accepted state does not freeze modification. Prior decisions and iterations remain history; a superseded page cannot accept the new version. Archived goals are not automatically reopened or merged.

Related added scope can stay in the goal using `scopeChange` and the user's actual authorization, preserving the previous definition. Independent outcomes belong in separate milestones. Ordinary bugs, failed tests, mock corrections, refactoring and changes required to satisfy existing criteria are implementation work, not `apply_feedback_route`. Use that tool only for the user's explicit change to confirmed behavior/design, added scope or deferral, with the matching actual `intentChangeBasis`.

`record_progress(action="DEFER")` records a real pause and its unresolved work without erasing history. Do not use it merely because an independent check is waiting while other authorized work can continue. Retain applicable earlier feedback and unresolved issues; a later checkpoint is not proof that those issues were resolved.

## Optional human acceptance

Only optional `GOAL_ACCEPTANCE` applies to v4. Apply the entrypoint's explicit page-request rule. Pending acceptance does not block edits; actual submitted human acceptance is separate from technical delivery. Existing accepted baselines remain references. A v4 candidate stays a candidate: delivery or acceptance does not silently promote it.
