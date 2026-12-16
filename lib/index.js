/**
 * `dsh-1c-xml-tools` — 1C development tools for DSH.
 *
 * Two contributions, one bundle:
 *
 * - **75 tools.** Their implementations are the MIT-licensed PowerShell compilers
 *   from {@link https://github.com/Nikolay-Shirokov/cc-1c-skills cc-1c-skills},
 *   vendored verbatim under `assets/skills/`. The bundle contributes no XML logic of
 *   its own: it validates arguments, runs one script, and reports the outcome. Two
 *   further tools — `erf_schema_check` and `erf_verify` — are implemented in
 *   JavaScript here, because they answer questions the platform cannot: whether a
 *   schema's names resolve, and whether the artefacts' edits reached the binary.
 * - **One skill**, the procedure for building an external report on a data
 *   composition schema. It exists because a tool catalogue is not a process: having
 *   `skd_compile` and `epf_build` available did not force anyone to confirm that the
 *   fields match the query or that the build captured the edits.
 *
 * Vendoring rather than referencing keeps the bundle self-contained — an
 * installation needs no sibling checkout — at the cost of updating the copies by
 * hand. `assets/VENDOR.md` records the pinned upstream revision.
 *
 * @module dsh-1c-xml-tools
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { TOOLS } from './catalog.js'
import { DEFAULT_TIMEOUT_MS, exists, resolveRuntime, runScript } from './runner.js'
import { checkSchema, formatReport } from './schema-check.js'
import { compareTrees, formatComparison } from './tree-compare.js'

// `import.meta.url` points at this file, so one `dirname` lands in `lib/` and the
// second reaches the package root, where `assets/` is a sibling of `lib/`.
const LIB_DIR = dirname(fileURLToPath(import.meta.url))
const PACKAGE_DIR = dirname(LIB_DIR)

/**
 * Directory holding the vendored skills, in upstream's own layout.
 *
 * The layout matters: a vendored script resolves a sibling skill through
 * `$PSScriptRoot/../../<skill>/scripts/<skill>.ps1` — `meta-edit` auto-runs
 * `meta-validate` that way. Flattening the scripts into one directory would
 * silently disable that step rather than fail, so `assets/skills/<skill>/scripts/`
 * mirrors the upstream tree exactly.
 */
const SKILLS_DIR = join(PACKAGE_DIR, 'assets', 'skills')

/**
 * Directory holding this bundle's own skill bodies.
 *
 * Separate from `assets/skills/`: that tree is a verbatim mirror of upstream and is
 * re-copied wholesale by `npm run vendor`, so nothing hand-written may live in it.
 */
const SKILL_ROOT = join(PACKAGE_DIR, 'skill')

/** The procedure skill this bundle contributes. */
const PROCEDURE_SKILL = 'dsh-1c-erf-skd'
const PROVIDER_NAME = '1c-xml-tools'

/** Cordis plugin name. */
export const name = 'dsh-1c-xml-tools'

/** The registries this bundle contributes to. */
export const inject = ['skills', 'tools']

/**
 * The tools implemented in JavaScript by this bundle.
 *
 * They are not in `catalog.js` because that catalog is generated from the vendored
 * scripts' `param()` blocks, and these answer questions no script answers: whether a
 * schema's names resolve, and whether an artefact's edits reached the binary.
 * Exported so the structural check can assert what is registered without repeating
 * the list.
 */
export const IMPLEMENTED_TOOLS = ['erf_schema_check', 'erf_verify']

/**
 * Normalize the row configuration.
 *
 * A locally linked bundle resolves no Harness packages, so the row is validated
 * here rather than through a `Config` schema. A wrong type is reported once at
 * activation instead of failing the whole plugin.
 *
 * @param ctx - the calling context, used for diagnostics.
 * @param config - the raw `config` mapping from the Loader row.
 * @returns the resolved configuration.
 */
function resolveConfig(ctx, config) {
  const powershell = config?.powershell ?? null
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS

  if (powershell !== null && (typeof powershell !== 'string' || powershell.length === 0)) {
    ctx.logger.warn(`${name}: powershell must be a non-empty string or null; using runtime autodetection`)
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    ctx.logger.warn(`${name}: timeoutMs must be a positive number; using ${DEFAULT_TIMEOUT_MS}`)
  }

  return {
    powershell: typeof powershell === 'string' && powershell.length > 0 ? powershell : null,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS,
  }
}

/**
 * Build the JSON Schema a model reads for one tool.
 * @param spec - the catalog entry.
 * @returns the `parameters` schema for the tool definition.
 */
function parametersSchema(spec) {
  const properties = {}
  for (const [key, parameter] of Object.entries(spec.parameters)) {
    properties[key] = {
      type: parameter.type,
      description: parameter.description,
    }
    // A `[ValidateSet]` in the script becomes a JSON Schema `enum`, so an
    // out-of-list value is visible in the schema rather than rejected by
    // PowerShell after the call.
    if (Array.isArray(parameter.enum) && parameter.enum.length > 0) {
      properties[key].enum = parameter.enum
    }
  }
  return {
    type: 'object',
    properties,
    required: [...spec.required],
    additionalProperties: false,
  }
}

/**
 * Reduce a run outcome to the text a model should see.
 *
 * Upstream prints a complete report ending in a newline; the trailing whitespace
 * is trimmed so it does not pad the transcript, and a timeout is stated
 * explicitly because the partial output alone reads like an ordinary failure.
 *
 * @param result - the outcome from {@link runScript}.
 * @param timeoutMs - the budget that was applied.
 * @returns the message to return.
 */
function describeOutcome(result, timeoutMs) {
  const body = result.output.trim()
  if (result.timedOut) {
    const budget = formatDuration(timeoutMs)
    return body.length > 0
      ? `${body}\n\n[timeout] The compiler was stopped after ${budget}.`
      : `[timeout] The compiler produced no output within ${budget}.`
  }
  if (body.length === 0) {
    return `The compiler exited with code ${result.exitCode} and produced no output.`
  }
  return body
}

/**
 * State a timeout budget in the unit that reads correctly.
 *
 * Rounding to whole minutes reported a sub-minute budget as "0 min" and inflated
 * 90 s to "2 min", so the number a user saw could be wrong in both directions.
 * Seconds are used below a minute and whole minutes above it, with a decimal only
 * when the minutes are not exact.
 *
 * @param timeoutMs - the applied budget in milliseconds.
 * @returns a phrase such as `45 s`, `3 min` or `1.5 min`.
 */
function formatDuration(timeoutMs) {
  const seconds = timeoutMs / 1000
  if (seconds < 60) return `${Math.round(seconds)} s`
  const minutes = seconds / 60
  return Number.isInteger(minutes) ? `${minutes} min` : `${minutes.toFixed(1)} min`
}

/**
 * Register every catalog tool on `ctx.tools`.
 *
 * Registration is synchronous and happens once per plugin activation; the
 * runtime probe is deferred to the first call so activation never blocks on
 * spawning a shell.
 *
 * @param ctx - the calling Cordis context.
 * @param config - validated row configuration.
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(ctx, config)

  for (const spec of TOOLS) {
    const scriptPath = join(SKILLS_DIR, spec.skill ?? spec.script.replace(/\.ps1$/, ''), 'scripts', spec.script)

    ctx.tools.register({
      name: spec.name,
      description: spec.description,
      parameters: parametersSchema(spec),

      output: {
        // The compilers emit a human-readable report; the schema is deliberately
        // permissive because the exact shape varies per script and per outcome.
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
      },

      async execute(args) {
        const input = args ?? {}

        if (!(await exists(scriptPath))) {
          throw new Error(
            `${name}: the vendored script ${scriptPath} is missing from the installed package. `
            + 'Reinstall the bundle; for a linked installation, check that the assets directory was not excluded.',
          )
        }

        const runtime = await resolveRuntime(resolved.powershell)
        if (runtime === null) {
          throw new Error(
            `${name}: neither "pwsh" nor "powershell.exe" could be started, so ${spec.name} cannot run. `
            + 'Install PowerShell 7, or set the "powershell" plugin option to the full path of a PowerShell executable.',
          )
        }

        const result = await runScript({
          runtime,
          scriptPath,
          parameters: input,
          timeoutMs: spec.timeoutMs ?? resolved.timeoutMs,
          signal: undefined,
        })

        const text = describeOutcome(result, spec.timeoutMs ?? resolved.timeoutMs)

        // A compiler reports failure through its exit code; returning the report
        // as an error keeps a failed run from reading as a successful one.
        if (result.exitCode !== 0) {
          throw new Error(text)
        }
        return text
      },

      // Each invocation writes into the project dump, so two calls must not run
      // concurrently against the same output tree.
      isConcurrencySafe: () => false,

      presentCall: args => ({
        card: 'terminal',
        title: spec.title,
        description: [args?.JsonPath, args?.ObjectPath, args?.FormPath, args?.TemplatePath, args?.ConfigDir, args?.OutputDir]
          .find(value => typeof value === 'string' && value.length > 0)
          ?? '',
      }),

      presentResult: (_args, result) => ({
        card: 'terminal',
        output: result.isError ? undefined : collectText(result.content),
        exitCode: result.isError ? 1 : 0,
      }),
    })
  }

  ctx.logger.info(`${name}: registered ${TOOLS.length} 1C compiler tools`)

  registerProcedureSkill(ctx)
  registerErfTools(ctx)
}

/**
 * Contribute the ERF-on-DCS procedure as one skill.
 *
 * The body is read on every load rather than cached: it is documentation the user
 * edits while working, and a stale copy would be silently wrong.
 *
 * @param ctx - the calling Cordis context.
 */
function registerProcedureSkill(ctx) {
  if (typeof ctx.skills?.registerProvider !== 'function') {
    // The tool half of this bundle works without a skill registry; losing the
    // procedure is a degraded install, not a reason to fail activation.
    ctx.logger.warn(`${name}: no skill registry available, so the ${PROCEDURE_SKILL} procedure was not contributed`)
    return
  }

  const skillDir = join(SKILL_ROOT, PROCEDURE_SKILL)
  const candidate = {
    name: PROCEDURE_SKILL,
    description:
      'Процедура сборки внешнего отчёта 1С (ERF) на схеме компоновки данных — шесть шагов от разведки '
      + 'метаданных до сверки собранного файла с исходниками, где автопроверка схемы и сверка бинарника '
      + 'блокируют сдачу. Применяй, когда нужно создать или доработать внешний отчёт на СКД, написать '
      + 'текст запроса для отчёта, собрать .erf и убедиться, что правки попали в файл.',
    whenToUse:
      'Нужен внешний отчёт на СКД; надо спроектировать схему компоновки, проверить её до сборки, '
      + 'разобрать текст запроса на синтаксис, собрать .erf из исходников либо доказать, что собранный '
      + '.erf соответствует отредактированным исходникам.',
    invocation: { modelInvocable: true, userInvocable: true },
    provider: PROVIDER_NAME,
    source: 'bundled',
    resourceBase: { kind: 'directory', path: skillDir },
    rank: 340,
    locator: PROCEDURE_SKILL,
  }

  ctx.skills.registerProvider(() => ({
    name: PROVIDER_NAME,
    list: () => Promise.resolve([candidate]),
    async get() {
      return {
        ...candidate,
        content: await readFile(join(skillDir, 'SKILL.md'), 'utf8'),
      }
    },
  }))
}

/**
 * Register the two gates the procedure depends on.
 *
 * Both are implemented here rather than delegated to a vendored script: no upstream
 * script answers "do this schema's names resolve" or "did the edits reach the
 * binary", and neither needs a 1C platform to answer. A blocking finding is thrown
 * so a caller cannot treat the gate as passed by ignoring the report text.
 *
 * @param ctx - the calling Cordis context.
 */
function registerErfTools(ctx) {
  ctx.tools.register({
    name: 'erf_schema_check',
    description:
      'Checks a DataCompositionSchema before it is used in a report: XML well-formedness, UTF-8 BOM, double-escaped '
      + 'entities, the template-body root, undeclared query parameters and undeclared settings parameters — these '
      + 'block. Field and settings name resolution and metadata references are reported as advisory warnings, '
      + 'because DCS resolves names by rules this check does not model. Works without a 1C platform. It does not run '
      + 'the query: BSL LS covers query syntax, skd_validate covers the dump format.',
    parameters: {
      type: 'object',
      properties: {
        TemplatePath: {
          type: 'string',
          description: 'Absolute path to the schema body — the report\'s Templates/<Имя>/Ext/Template.xml, not the template metadata file beside it.',
        },
        ConfigDir: {
          type: 'string',
          description: 'Absolute path to a configuration dump whose ChildObjects name the objects the query reads. Omit to skip the metadata check.',
        },
      },
      required: ['TemplatePath'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
    },
    async execute(args) {
      const templatePath = args?.TemplatePath
      if (typeof templatePath !== 'string' || templatePath.length === 0) {
        throw new Error('erf_schema_check: TemplatePath must be a non-empty string')
      }
      const configDir = typeof args?.ConfigDir === 'string' && args.ConfigDir.length > 0
        ? args.ConfigDir
        : undefined

      const result = checkSchema({ templatePath, configDir })
      const report = formatReport(result, templatePath)

      if (!result.ok) {
        const summary = result.errors.map(finding => `  ${finding.code}: ${finding.message}`).join('\n')
        throw new Error(`${report}\n\nBlocking defects:\n${summary}`)
      }
      return report
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'terminal',
      title: 'Проверка схемы компоновки данных',
      description: String(args?.TemplatePath ?? ''),
    }),
  })

  ctx.tools.register({
    name: 'erf_verify',
    description:
      'Compares a source tree against the tree disassembled from a built .erf, proving the edits reached the binary. '
      + 'Reports files missing from the artefact, files that differ, and files the artefact has but the sources do not. '
      + 'Disassemble the artefact first with epf_dump. Text is compared after normalising BOM and line endings; '
      + 'ConfigDumpInfo is ignored because the platform regenerates it.',
    parameters: {
      type: 'object',
      properties: {
        DumpDir: {
          type: 'string',
          description: 'Absolute path to the tree produced by epf_dump from the built .erf.',
        },
        SourceDir: {
          type: 'string',
          description: 'Absolute path to the source tree the .erf was built from.',
        },
      },
      required: ['DumpDir', 'SourceDir'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
    },
    async execute(args) {
      const dumpDir = args?.DumpDir
      const sourceDir = args?.SourceDir
      if (typeof dumpDir !== 'string' || dumpDir.length === 0) {
        throw new Error('erf_verify: DumpDir must be a non-empty string')
      }
      if (typeof sourceDir !== 'string' || sourceDir.length === 0) {
        throw new Error('erf_verify: SourceDir must be a non-empty string')
      }

      const result = compareTrees({ dumpDir, sourceDir })
      const report = formatComparison(result, dumpDir, sourceDir)

      if (!result.ok) {
        throw new Error(report)
      }
      return report
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'terminal',
      title: 'Сверка .erf с исходниками',
      description: String(args?.SourceDir ?? ''),
    }),
  })
}

/**
 * Flatten content blocks into the plain text a terminal card shows.
 * @param content - result content blocks.
 * @returns the concatenated text.
 */
function collectText(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}
