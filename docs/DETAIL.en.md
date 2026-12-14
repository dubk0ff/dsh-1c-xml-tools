# 1C XML compilers

18 tools for 1C XML sources: metadata objects, managed forms, data composition schemas.

## What it provides

The agent can **create and edit** a configuration dump, not merely read it. The tools emit
correct XML: namespaces, `GeneratedType` entries, UUIDs, element order, UTF-8 BOM.

## Three groups

| Group | Tools | Purpose |
|---|---|---|
| `meta_*` | 6 | metadata objects: create, edit, delete, validate, inspect, decompile to JSON |
| `form_*` | 7 | managed forms: create, edit, validate, inspect, to JSON, add, remove |
| `skd_*` | 5 | data composition schemas: create, edit, validate, inspect, to JSON |

## Typical cycle

1. **`dsh-1c-xml-specs`** — consult the format when the structure is unfamiliar.
2. **`meta_compile`** / **`form_compile`** / **`skd_compile`** — generate from JSON.
3. **`meta_validate`** / **`form_validate`** / **`skd_validate`** — check the result.
4. **`dsh-1c-bsl-lint`** — check the produced module.

Edit an existing artifact with `*_edit` rather than regenerating it: that preserves what you
did not touch.

## Important

- **1C:Enterprise is not required.** The tools work on XML directly.
- **Python is not required.** PowerShell scripts are vendored; the runtime is autodetected.
- **They write into the real dump**, including `Configuration.xml`. Keep it under Git.
- **Not covered:** MXL templates, roles, subsystems, extensions (CFE), XDTO, database operations.
