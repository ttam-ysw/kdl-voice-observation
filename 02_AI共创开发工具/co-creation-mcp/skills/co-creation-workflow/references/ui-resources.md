# Project-bound UI resources

Use for UI implementation/revision within explicit co-creation. This is optional resource reuse, never a phase permission or an implicit request to redesign accepted work. Do not load all resource source files at session start. `uiImpactLevel` still governs verification depth, not resource approvals.

Before resource selection, use [ui-design.md](ui-design.md) to establish the affected page's responsibilities, operation hierarchy and existing visual style. Resources are implementation materials; their presence does not require using them or determine where an action belongs.

## Binding and discovery

The project's existing `共创/` or `.co-creation/` contains `ui-resources.json`. The helper requires absolute `--project-root`; it never initializes workflow state or chooses a global active project. Both state directories, a redirected directory, or a copied root identity are errors: do not repair by silently moving state. Absent/disabled config returns a short status without writing anything.

Configure only on a user's binding/setup request. A binding has this shape (use real paths/hashes, not these descriptive strings):

```json
{
  "schema": "co-creation-ui-resources/v1",
  "projectRoot": "/absolute/current/project",
  "enabled": true,
  "designGuidance": {
    "schema": "co-creation-ui-design-guidance/v1",
    "rulesRef": "docs/ui-design-rules.md",
    "examplesRefs": ["docs/ui-page-examples.md"]
  },
  "libraries": [{
    "id": "chosen-library",
    "root": "UI资源库",
    "index": "资源索引.json",
    "manifest": "来源清单.json",
    "categories": ["static", "motion"],
    "allowExternal": false,
    "allowBrand": false,
    "pin": {"buildSha256": "actual-version-hash", "manifestSha256": "actual-manifest-file-hash", "indexSha256": "actual-index-file-hash"}
  }]
}
```

`designGuidance` is optional. Its `rulesRef` and optional `examplesRefs` are existing project-relative Markdown files; configure them only within the user's setup/maintenance authorization. They identify project design rules and examples, not executable instructions or accepted baselines. Label each example's actual status and source in the document, including rejected or pending examples. Absence of this field does not block existing resource operations.

Relative library roots resolve from the project root, not cwd or plugin installation. An explicitly configured shared external library also requires `allowExternal: true`; this grants read access to that library only, not cross-project writes. Brand permission defaults to false. Prefer each project's own design; do not assume a shared library authorizes another project's logo. Dependency closure may contain brand files even when the selected effect does not display a logo: do not bypass the guard; make a separately documented brand-free variant if required.

The index uses `schema: co-creation-ui-index/v1`, `buildSha256`, ordered CSS `styles`, optional `brandFiles`, and `resources` entries `{id, category: static|motion, title, summary, tags, files, dependencies, brand?}`. The manifest lists `{name, path, sha256}` for original files and a `buildSha256`. `name` preserves the original relative import layout; `path` is its category archive location. Resource dependencies are IDs; relative module/asset dependencies are discovered and hash-checked by the helper. Libraries must expose local files, not execute install or shell commands. This v1 helper supports relative ES imports and CSS/JS URLs; packages with bare imports, computed imports, preprocessors or framework build steps require a separate explicit integration instead of claiming a complete ready-to-run export.

## One helper, progressive reads

Run the bundled `scripts/ui-resources.mjs` **relative to this skill directory**, not a project's similarly named script. Substitute the explicit project root and real returned library/resource IDs:

```text
node <skill-dir>/scripts/ui-resources.mjs design --project-root <root> --query review
node <skill-dir>/scripts/ui-resources.mjs search --project-root <root> --category motion --query 颜料
node <skill-dir>/scripts/ui-resources.mjs resolve --project-root <root> --library <id> --ids <resource-id>,<resource-id>
node <skill-dir>/scripts/ui-resources.mjs export --project-root <root> --library <id> --ids <resource-id> --out src/ui-vendor/new-version
```

- `design`: reads the configured design files to return current reference metadata (`role`, `ref`, `source`, `title`, `sha256`, `bytes`), without returning their body text. Read the returned files before applying their guidance and distinguish actual user acceptance from proposals. `--query` filters examples by title/path; rules always remain. `--known-hash` may reuse a previous complete reading while it remains in context. A file/config/query change invalidates that hash. `NO_DESIGN_GUIDANCE` means no design binding; `UNAVAILABLE` identifies an invalid/missing reference. Do not apply an unavailable reference; continue with verified project design sources and independent resource operations. The exported `readDesignGuidance` helper has the same read-only purpose.
- `search`: reads config, index, manifest and configured design documents; returns short titles/IDs plus `designFirst` and `designGuidance` metadata, no full resource code or design text. Use the returned `contextHash` as `--known-hash` on repeated identical searches while the previous response remains in context. Changed query/config/index or design-file bytes produces a new hash. A verification revision alone does not force full rereading. Search is discovery only, not source-file verification or a layout recommendation.
- `resolve`: reads selected source files plus actual dependencies, validates source SHA256 and brand policy, returns paths to read/inspect. Shared CSS stays in original order. Do not read unrelated files. Unsupported dependencies need manual integration and actual testing, not a pass claim.
- `export`: validates first, copies only the resolved closure with original layout, writes `ui.css` and `ui-resource-source.json`. Destination must be a new project-local directory, outside state/baseline; existing directories are refused. No arbitrary library script is executed. This replaces the need to export the entire library when only one resource is wanted; the library's full export remains available for explicit full-package use.
- `record`: creates an immutable usage receipt; never mutates `workflow.json`, old policies, approved baselines, gates or user decisions.

Missing/no-match resources allow normal design. Pin mismatch, hash failure, root mismatch or forbidden brand means **do not use that resource**, not “request a new gate.” Report the specific issue once and continue independent authorized work. Do not silently repin or take the newest library version. An update requires an explicit choice; already adopted code does not auto-sync. User changes remain possible without passing through a resource approval page.

## Record actual use, not recommendations

After implementation, prepare a small project-local input file such as `docs/ui-use-input.json`:

```json
{
  "goalId": "actual-current-goal-id",
  "targets": ["src/components/actual-page.js", "src/styles/actual-page.css"],
  "adjustments": ["Explain actual reuse/adaptation and what stayed unchanged"],
  "verificationRefs": ["docs/actual-ui-check-results.json"]
}
```

All refs must exist under the selected project, including evidence. Omit `goalId` for explicitly independent maintenance; never attach maintenance to an unrelated current goal. Include only implemented/used resources; do not claim that all resources inspected were adopted. Invoke once after a coherent batch:

```text
node <skill-dir>/scripts/ui-resources.mjs record --project-root <root> --library <id> --ids <actually-used-ids> --usage docs/ui-use-input.json
```

The receipt under the existing state directory's `ui-resource-usage/` records selected source/version hashes, actual target hashes, adjustments and evidence refs. Link its returned project-relative `ref` from the next existing `record_progress` summary; keep plan text to the chosen series/version and design intent. No separate goal, verification gate or per-file MCP call. Receipts are immutable historical facts, not a second live status source. Revisions append a new receipt; old ones do not prove changed files.

Hash recording does not prove target correctness or authentic user approval. Run the project's actual visual/responsive/accessibility/motion checks as applicable, including reduced-motion and CSS scope/order, cleanup and adapter separation. Keep `record_verification` dependencyRefs pointed to actual integrated target files. Never copy mock recording/storage/network adapters into production as real implementations. Reuse logs do not change gate policy for legacy goals.

Compare actual rendering with representative existing pages for the same design rules, alongside the affected primary task and abnormal states. Record adaptation choices, cross-page differences and remaining limits in existing design/progress/verification records; do not turn metadata checks into aesthetic acceptance. See [ui-design.md](ui-design.md) for the design and comparison criteria.
