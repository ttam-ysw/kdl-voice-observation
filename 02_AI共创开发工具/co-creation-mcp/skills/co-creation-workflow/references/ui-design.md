# UI structure, style and actual rendering

Use for an authorized UI design or revision within co-creation. This reference guides internal design decisions; it creates no goal, mandatory design stage, fixed human gate or new execution permission. Existing goals keep their saved policies. A local repair can use a short note about the affected element/state; a substantial page or journey needs enough structure to explain its decisions. Do not require two drafts, a separate prototype or a new document for every change.

## Establish the task and page structure

Inspect the current page, relevant behavior, user feedback and project design sources before choosing components. Use the project's actual users, target devices and states; do not assume desktop administration or invent product capabilities. Keep literal user requirements separate from design proposals.

For the affected scope, explain:

- Page responsibility: who uses it, in what context, to complete which task and with what success result.
- Region tree: page context/navigation, task content, related detail and operation areas. State what users should see first, what remains available and what is revealed when needed.
- Operation ownership: for each relevant action, its target, role/permission, trigger/state, visibility, priority, disabled reason, entry, return destination and abnormal/recovery path. Existing semantics and data responsibilities remain authoritative.

A region tree is a compact description, not a required diagram. For example, a review page may have context, a filtered item list, selected-item detail and item actions; its layout follows the actual task and device constraints. Status, navigation, selection and commands should use controls that convey those purposes.

Relocate features only with an explicit destination and discoverable entry. Do not silently remove behavior for visual simplicity. Primary emphasis depends on the current task/state; it is not a universal one-button limit. Frequent actions, ongoing-task controls and relevant recovery must remain easy to find. Do not collapse all secondary information or forbid cards: group by meaning and choose visibility from actual use.

When direction is genuinely ambiguous, compare materially different task structures or use a simple prototype with representative content. Color changes do not constitute a different structure. If direction is established or the correction is local, continue from it without adding an approval checkpoint.

## Map the project's visual language

Read the current design system, implemented tokens, accepted examples and applicable user corrections. Where design guidance is configured, use the helper's `design` command from [ui-resources.md](ui-resources.md), then read the returned files. Metadata alone does not tell whether a pattern is accepted.

Map the affected regions to existing sources for typography, spacing/alignment, color meaning, shapes/borders/elevation, icons, wording, navigation, state feedback and motion. Use real token names or implementation references where available. Do not invent fixed values for every project or copy another project's brand and interaction constraints.

Consistency concerns stable meaning and treatment across pages, not identical layouts. A warning, selected state, page-level action or item-level action should retain its established expression; task-specific density and grouping can differ. Check the same elements across representative pages and states rather than styling each page in isolation.

If the system lacks a suitable variant, identify the specific gap and propose or implement a scoped extension within the user's authorization. Record the reason and affected pages. Preserve frozen originals and existing approvals; a new variant or delivered page does not silently replace an accepted baseline.

## Select and adapt resources

Use the project's current shared components, state/lifecycle ownership and modal host. Preserve the approved visual behavior while adapting old DOM/CSS examples into that architecture; a historical resource does not authorize restoring an obsolete controller, adding a second UI root or changing frameworks. Check its current component/contract rules and run the affected current-stack checks, not only a legacy build.

Choose resources after task structure and style mapping. Inspect selected source/dependency requirements: a page-level example may depend on a particular DOM, CSS order or controller and may not be a portable component. Resource reuse should serve the design rather than force the page into the resource's demo layout.

Keep a concise choice record in the existing design/progress material: design need, applicable resource/version or existing component, compatibility gap, adopted adaptation or extension, style source and verification needed. Include only meaningful choices. Resolve/export and immutable use receipts follow [ui-resources.md](ui-resources.md); a receipt proves recorded use, not good design.

Project examples should identify their page/task, applicable scope, source and actual status: user-accepted, proposed, pending or user-rejected. A rejected example can explain a concrete failure with the user's real source and a corrective direction; it must not become an accepted reusable pattern. Do not infer acceptance from inclusion in a library, a passing test or later silence. When a correction supersedes an earlier example, preserve its history and label the relationship.

## Verify the main task and compare pages

Run the actual affected UI and inspect its rendering with representative, non-sensitive content. Use the project's intended viewport/device scope and relevant states: normal content, empty/loading states, long/dense content, active tasks, permission differences and error/recovery. Scale checks to the impact; do not expand every small edit into a full redesign or unrelated device project.

Walk the main user task and relevant transitions. Check that users can identify their context, current state and next action; controls belong to the right target; content and actions remain reachable; overlays or fixed controls do not obscure required content; return navigation retains the expected context; failures give usable recovery. Use applicable keyboard, touch and reduced-motion checks. Browser emulation is not physical-device evidence.

Compare actual screenshots/rendering against relevant accepted project references and representative adjacent pages. Assess typography, spacing, color/state meanings, repeated controls, navigation, interaction and motion together. State any intentional difference and its task reason. Functional/hash/metadata checks cannot prove visual hierarchy, attractiveness or user satisfaction.

Report concrete findings and repairs with actual artifacts: which state/page was examined, what interfered with the task or style consistency, what changed and what remains unverified. A static image cannot prove interaction or motion; implementation screenshots cannot stand in for missing historical originals. Preserve sources and distinguish local checks, live-service/device results and user acceptance.

Use existing design refs, progress batches and verification records for this evidence. Do not create an extra goal or per-element approval flow. Continue already authorized work; request any genuine missing permission under the applicable workflow, not because a design helper returned a status.
