# Vendored upstream

The PowerShell scripts under `skills/` are copied verbatim from
[cc-1c-skills](https://github.com/Nikolay-Shirokov/cc-1c-skills) by Nikolay Shirokov,
MIT licensed. They are not modified: a local change would have to be re-applied on
every upstream update and would make bug reports impossible to reason about.

| | |
|---|---|
| Repository | https://github.com/Nikolay-Shirokov/cc-1c-skills |
| Revision | `abc5c3dcb68b3b22554c7e837ce014f7b6528c0c` |
| Commit date | 2026-12-12 |
| License | MIT (see `LICENSE`) |
| Runtime | PowerShell 5.1 and 7 — no modules, no external dependencies |

## Why these scripts

Upstream ships each skill twice: a PowerShell script (the master) and a Python port
(derived, and documented as not to be edited first). Only the `.ps1` files are
vendored here. The Python ports additionally require `lxml`, and would need a Python
interpreter on the machine; PowerShell is present on every Windows host that runs 1C.

The tree mirrors upstream exactly — `skills/<skill>/scripts/<file>.ps1` — because the
scripts resolve each other through `$PSScriptRoot`. `meta-edit` locates the validator at
`$PSScriptRoot/../../meta-validate/scripts/meta-validate.ps1` and runs it after a
successful edit; flattening the scripts into one directory makes that lookup fail, and it
fails *quietly* (the edit still succeeds, only the follow-up validation is skipped).

Only the `.ps1` files are vendored, not the upstream `SKILL.md` and `reference/` trees:
those document the skills for a model reading them as files, while this bundle carries the
same guidance in its own `skill/` and in each tool's schema.

## Updating

1. Fetch the desired upstream revision.
2. Run `npm run vendor -- --from <checkout>` to copy every `.ps1` into the matching
   `<skill>/scripts/` directory.
3. Update the revision and date in this file and in `CHANGELOG.md`.
4. Run `npm run check && npm test`, then exercise `meta_compile`, `form_compile` and
   `skd_compile` against a real configuration dump before releasing.

## Files

| Upstream skill | Vendored as |
|---|---|
| `meta-compile` | `meta-compile/scripts/meta-compile.ps1` |
| `meta-edit` | `meta-edit/scripts/meta-edit.ps1` |
| `meta-remove` | `meta-remove/scripts/meta-remove.ps1` |
| `meta-validate` | `meta-validate/scripts/meta-validate.ps1` |
| `meta-info` | `meta-info/scripts/meta-info.ps1` |
| `meta-decompile` | `meta-decompile/scripts/meta-decompile.ps1` |
| `form-compile` | `form-compile/scripts/form-compile.ps1` |
| `form-edit` | `form-edit/scripts/form-edit.ps1` |
| `form-validate` | `form-validate/scripts/form-validate.ps1` |
| `form-info` | `form-info/scripts/form-info.ps1` |
| `form-decompile` | `form-decompile/scripts/form-decompile.ps1` |
| `form-add` | `form-add/scripts/form-add.ps1` |
| `form-remove` | `form-remove/scripts/remove-form.ps1` ← upstream's own name |
| `skd-compile` | `skd-compile/scripts/skd-compile.ps1` |
| `skd-edit` | `skd-edit/scripts/skd-edit.ps1` |
| `skd-validate` | `skd-validate/scripts/skd-validate.ps1` |
| `skd-info` | `skd-info/scripts/skd-info.ps1` |
| `skd-decompile` | `skd-decompile/scripts/skd-decompile.ps1` |

Upstream does not always name a skill's script after the skill — `form-remove` ships
`remove-form.ps1` — so the catalog records the skill directory separately from the file
name, and `scripts/vendor.mjs` locates each file by listing the skill's `scripts`
directory instead of reconstructing the name.
