/**
 * `dsh-1c-xml-tools` — 1C metadata, form and data-composition compilers as DSH tools.
 *
 * The implementations are the MIT-licensed PowerShell compilers from
 * {@link https://github.com/Nikolay-Shirokov/cc-1c-skills cc-1c-skills}, vendored
 * verbatim under `assets/scripts`. This package contributes no XML logic of its
 * own: it validates arguments, runs one script, and reports the outcome.
 *
 * Vendoring rather than referencing keeps the bundle self-contained — an
 * installation needs no sibling checkout — at the cost of updating the copies by
 * hand. `assets/VENDOR.md` records the pinned upstream revision.
 *
 * @module dsh-1c-xml-tools
 */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { TOOLS } from './catalog.js'
import { DEFAULT_TIMEOUT_MS, exists, resolveRuntime, runScript } from './runner.js'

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

/** Cordis plugin name. */
export const name = 'dsh-1c-xml-tools'

/** The tool registry this bundle contributes to. */
export const inject = ['tools']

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
