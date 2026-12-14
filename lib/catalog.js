/**
 * Tool catalog for the vendored cc-1c-skills scripts.
 *
 * Two halves, deliberately separated:
 *
 * - **Authored here**: each tool's name, its script, and the description a model
 *   reads. These are judgement calls no script can supply.
 * - **Generated**: the parameters a tool accepts, read from the script's own
 *   `param()` block into `params.generated.js`, with descriptions drawn from
 *   `param-descriptions.js`.
 *
 * The split exists because a hand-written parameter list drifts. It silently
 * drops a parameter added upstream — which reads to a model as "this tool cannot
 * do that" — and keeps ones that were removed, which fails at call time. Reading
 * the shapes from the scripts makes that class of bug impossible.
 *
 * @module dsh-1c-xml-tools/catalog
 */

import { CONTRACTS } from './params.generated.js'
import { TOOLS_EXTRA } from './catalog-extra.js'

/**
 * @typedef {object} ToolSpec
 * @property {string} name - tool name exposed to the model.
 * @property {string} script - vendored `.ps1` file name.
 * @property {string} [skill] - upstream skill directory, when it differs from the
 *   script's base name. Upstream does not always name a skill's script after the
 *   skill: `form-remove` ships `remove-form.ps1`.
 * @property {string} title - short human title for the plugin listing.
 * @property {string} description - what the tool does, for the model.
 * @property {Record<string, object>} parameters - parameter contract, generated.
 * @property {string[]} required - parameter names that must be supplied, generated.
 * @property {number} [timeoutMs] - per-tool budget overriding the default.
 */

/**
 * The metadata half of each tool: everything not derivable from a script.
 *
 * @type {readonly object[]}
 */
const TOOLS_CORE = [
  // ---------------------------------------------------------------- metadata
  {
    name: 'meta_compile',
    script: 'meta-compile.ps1',
    title: 'Создать объект метаданных',
    description:
      'Creates a 1C metadata object from a JSON definition: generates the object XML, its module, and registers it in '
      + 'Configuration.xml. Covers 23 object kinds (Catalog, Document, Register, Enum, Constant, CommonModule, Report, '
      + 'DataProcessor and others), attributes and tabular sections with a shorthand type syntax. '
      + 'Use it to add a new metadata object instead of hand-writing its XML.',
  },
  {
    name: 'meta_edit',
    script: 'meta-edit.ps1',
    title: 'Изменить объект метаданных',
    description:
      'Edits an existing metadata object\'s XML: adds, removes and modifies attributes, tabular sections, dimensions, '
      + 'resources, enum values, columns, forms, templates, commands, owners and register records, or sets object '
      + 'properties. Two modes: a JSON definition file for structural edits, or a single inline operation. '
      + 'Use it to change an object that already exists; to create one use meta_compile.',
  },
  {
    name: 'meta_remove',
    script: 'meta-remove.ps1',
    title: 'Удалить объект метаданных',
    description:
      'Deletes a metadata object from a configuration dump: its XML file, its directory, and its entry in '
      + 'Configuration.xml. Use it to remove an object instead of deleting files by hand and leaving the dump inconsistent.',
  },
  {
    name: 'meta_validate',
    script: 'meta-validate.ps1',
    title: 'Проверить объект метаданных',
    description:
      'Validates one or more metadata object XML files against the dump format: element order, required elements, '
      + 'type declarations, references and registration in Configuration.xml. Accepts a single file or a directory. '
      + 'Use it after editing an object by hand, or when a dump fails to load into 1C.',
  },
  {
    name: 'meta_info',
    script: 'meta-info.ps1',
    title: 'Разобрать объект метаданных',
    description:
      'Reads a metadata object XML and reports its structure: kind, properties, attributes and their types, tabular '
      + 'sections, forms, templates and commands, in a compact text form. Use it to understand an existing object '
      + 'before editing it, instead of reading a large XML file directly.',
  },
  {
    name: 'meta_decompile',
    script: 'meta-decompile.ps1',
    title: 'Объект метаданных в JSON',
    description:
      'Converts an existing metadata object XML back into the JSON definition that meta_compile accepts. Use it to '
      + 'clone an object by round-tripping it, or to see the definition form of something already in the dump.',
  },

  // ------------------------------------------------------------------- forms
  {
    name: 'form_compile',
    script: 'form-compile.ps1',
    title: 'Создать управляемую форму',
    description:
      'Creates a managed form from a JSON definition: generates Form.xml with its element tree, attributes, commands '
      + 'and events, and registers the form in its owner object. Can also derive a form from an existing object '
      + 'definition. Use it to add a form instead of writing Form.xml by hand.',
  },
  {
    name: 'form_edit',
    script: 'form-edit.ps1',
    title: 'Изменить управляемую форму',
    description:
      'Edits an existing managed form from a JSON description of operations: adds, removes, moves, changes and '
      + 'reorders elements, commands, attributes and event handlers in Form.xml. Use it to modify a form; to create '
      + 'one use form_compile.',
  },
  {
    name: 'form_validate',
    script: 'form-validate.ps1',
    title: 'Проверить управляемую форму',
    description:
      'Validates a managed form: Form.xml structure, element tree consistency, attribute and command references, '
      + 'event handler bindings, and the link to the owning object and its module. Use it after editing a form by '
      + 'hand or when a form fails to open in 1C.',
  },
  {
    name: 'form_info',
    script: 'form-info.ps1',
    title: 'Разобрать управляемую форму',
    description:
      'Reads a managed form and reports its structure: element tree with types and data paths, attributes, commands '
      + 'and event handlers, in a compact text form. Use it to understand a form before editing it, instead of '
      + 'reading Form.xml directly.',
  },
  {
    name: 'form_decompile',
    script: 'form-decompile.ps1',
    title: 'Форма в JSON',
    description:
      'Converts an existing managed form back into the JSON definition that form_compile and form_edit accept. '
      + 'Use it to clone a form or to see its definition form.',
  },
  {
    name: 'form_add',
    script: 'form-add.ps1',
    title: 'Добавить форму объекту',
    description:
      'Adds an empty managed form to an existing object and registers it. Use it when a form is needed but its '
      + 'content will be written later or edited directly; to generate content use form_compile.',
  },
  {
    name: 'form_remove',
    script: 'remove-form.ps1',
    skill: 'form-remove',
    title: 'Удалить форму объекта',
    description:
      'Removes a managed form from an object: its files, and its entry in the object XML. Use it instead of '
      + 'deleting the form directory by hand.',
  },

  // ------------------------------------------------------------- data composition
  {
    name: 'skd_compile',
    script: 'skd-compile.ps1',
    title: 'Создать схему компоновки данных',
    description:
      'Creates a DataCompositionSchema (СКД) from a JSON definition: data sources and sets, links, calculated and '
      + 'total fields, parameters, area templates and settings variants. Use it to write a report\'s schema instead '
      + 'of hand-writing DataCompositionSchema XML.',
  },
  {
    name: 'skd_edit',
    script: 'skd-edit.ps1',
    title: 'Изменить схему компоновки данных',
    description:
      'Edits an existing DataCompositionSchema through one of 25 targeted operations: adds, removes and modifies '
      + 'data sets, fields, parameters, calculated fields, filters and settings variants without rewriting the '
      + 'schema. Use it to change an existing report schema; to create one use skd_compile.',
  },
  {
    name: 'skd_validate',
    script: 'skd-validate.ps1',
    title: 'Проверить схему компоновки данных',
    description:
      'Validates a DataCompositionSchema: element order against the platform XSD for the dump format version, data '
      + 'set and field consistency, parameter and calculated-field references, and settings structure. Use it after '
      + 'editing a schema or when a report fails to generate.',
  },
  {
    name: 'skd_info',
    script: 'skd-info.ps1',
    title: 'Разобрать схему компоновки данных',
    description:
      'Reads a DataCompositionSchema and reports its structure: data sets with fields and their types, links, '
      + 'calculated fields, parameters, filters and settings variants, in a compact text form. Use it to understand '
      + 'a report schema before editing it.',
  },
  {
    name: 'skd_decompile',
    script: 'skd-decompile.ps1',
    title: 'Схема компоновки данных в JSON',
    description:
      'Converts an existing DataCompositionSchema back into the JSON definition that skd_compile accepts. Use it to '
      + 'clone a report schema or to see its definition form.',
  },
]

/**
 * Attach the generated contract to each authored entry.
 *
 * A tool whose skill has no contract is a bug in the catalog, not a degraded tool:
 * it would be advertised with no parameters at all, so it fails loudly here rather
 * than presenting a schema that accepts nothing.
 *
 * @param specs - the authored entries.
 * @returns the entries with `parameters` and `required` filled in.
 */
function attachContracts(specs) {
  return specs.map(spec => {
    const skill = spec.skill ?? spec.script.replace(/\.ps1$/, '')
    const contract = CONTRACTS[skill]
    if (!contract) {
      throw new Error(
        `catalog: no generated parameter contract for "${skill}" (tool ${spec.name}). `
        + 'Run `npm run gen` after vendoring the script.',
      )
    }
    return { ...spec, parameters: contract.parameters, required: contract.required }
  })
}

/**
 * The complete tool catalog: this module's groups followed by `catalog-extra`'s.
 *
 * @type {readonly object[]}
 */
export const TOOLS = attachContracts([...TOOLS_CORE, ...TOOLS_EXTRA])

/**
 * Look up one tool specification.
 * @param name - tool name.
 * @returns the specification, or `undefined` when the catalog has none.
 */
export function findTool(name) {
  return TOOLS.find(tool => tool.name === name)
}
