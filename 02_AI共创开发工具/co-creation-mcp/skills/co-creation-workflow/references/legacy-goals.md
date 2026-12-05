# Saved v1–v3 goal compatibility

Read only when the selected saved goal/draft uses v1–v3, including missing-version goals interpreted as v1. Preserve its exact policy, IDs, decisions and history. Restarting, draft revision, feedback or plugin updates do not migrate it; only separately authorized migration can change policy. New v4 goals use [v4-workflow.md](v4-workflow.md).

| Saved policy | Human gates |
|---|---|
| UI0 | Goal confirmation and final acceptance |
| UI1 v2/v3 | Goal and final; internal design/Demo contract remains |
| UI2 v3 | Goal, combined design direction/prototype, final |
| Legacy UI1/2 and UI3 | Saved source, design, Demo, final and applicable baseline gates |

## Design and evidence

UI1 v2/v3 goal confirmation selects autonomous design. Register the proposal and accepted baseline, submit evidence-backed `DESIGN_REVIEW`, then continue through a shared-component mock Demo, implementation and required checks without intermediate human questions. Internal passes never create user decisions. Design changes retain the saved internal-review requirements.

For UI2 v3, set `goal.designInput` when the user supplies or plans a sketch; otherwise AI design is default. Goal confirmation includes the input. Register design materials and a lightweight mock prototype, perform its UI checks, then show it for feedback. `DESIGN_DIRECTION` is the single combined design/prototype decision; do not add separate source, textual-design or Demo approvals. After acceptance, implement and verify autonomously. Routine changes retain direction approval; material direction changes use `REDESIGN` and a new direction decision.

Other saved human-design policies retain their source/sketch/design/Demo gates. Existing accepted UI baselines must be referenced according to saved policy; do not substitute another project's baseline or reinterpret an old approval as approval of a changed design. UI3 baseline promotion requires accepted Demo and goal. After acceptance, `update_ui_context` may only supplement a final candidate baseline before promotion, without changing accepted design, scope or evidence.

Demo replacement normally invalidates evidence. On v3, documented `changeImpact` can preserve only passing non-UI checks whose evidence and registered dependency files still hash unchanged. UI checks rerun against changed Demo content. Never claim old evidence tested a new build.

Registered mock Demos use fictitious data, shared product components/tokens and no real API, secrets, microphone or external requests. Verify depth appropriate to the UI level: UI1 startup/affected states/visual consistency, UI2 interaction/responsiveness/basic accessibility, UI3 representative regression as well. Product backend, recording, actual browser persistence and hardware claims each need applicable evidence; emulation is not hardware verification.

## Present before a requested gate

The entrypoint's explicit page-request rule applies to all legacy human gates, including expired pages. Show usable results for feedback without creating a token; do not repeatedly ask whether to continue or open a page. Internal checks never create acceptance pages. A requested page still needs the actual submitted human decision; model statements or state edits cannot replace it.

Failed/partial checks call for repair or honest limitations. Complete independent authorized work while required device/user evidence is unavailable; final acceptance still requires all applicable checks. Do not import v4's modification behavior into a legacy gate when its saved policy differs. Requirement records and AI proposals do not replace signed gate decisions.
