/**
 * Extract each vendored script's parameter contract.
 *
 * A development tool, not part of the plugin's runtime: it reads the `param()`
 * block of every vendored script and prints the contract, so the catalog can be
 * checked against — or regenerated from — the scripts themselves rather than
 * from a hand-copied reading of them.
 *
 *   node scripts/params.mjs            # print every script's contract
 *   node scripts/params.mjs --diff     # print only where the catalog disagrees
 *   node scripts/params.mjs --json     # machine-readable contract
 *
 * @module dsh-1c-xml-tools/scripts/params
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { TOOLS } from '../lib/catalog.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS = join(ROOT, 'assets', 'skills')

/**
 * Find the entry-point script of a skill directory.
 *
 * A skill's script is usually named after the skill, but not always —
 * `form-remove` ships `remove-form.ps1`, `help-add` ships `add-help.ps1` — so
 * the file is chosen by preference and then by elimination.
 *
 * @param skillDir - absolute path to the skill directory.
 * @param skill - the skill's directory name.
 * @returns the absolute script path, or `null` when the skill has no `.ps1`.
 */
function entryScript(skillDir, skill) {
  const scriptsDir = join(skillDir, 'scripts')
  let files
  try {
    files = readdirSync(scriptsDir).filter(name => name.endsWith('.ps1'))
  } catch {
    return null
  }
  if (files.length === 0) return null

  const prefix = skill.replace(/^(epf|erf)-/, '')
  const preferred = [
    `${skill}.ps1`,
    `${prefix}.ps1`,
    `add-${prefix}.ps1`,
    `remove-${prefix}.ps1`,
    `init.ps1`,
  ]
  for (const candidate of preferred) {
    if (files.includes(candidate)) return join(scriptsDir, candidate)
  }
  return join(scriptsDir, files[0])
}

/**
 * Parse a script's `param()` block.
 *
 * Parameters carry an optional `[Parameter(Mandatory)]` attribute line, an
 * optional `[ValidateSet(...)]`, then a type, then `$Name` with an optional
 * default. Switches take no default. The block ends at a line that is exactly
 * `)`.
 *
 * @param source - the script's text.
 * @returns one entry per parameter, in declaration order.
 */
export function parseParams(source) {
  const lines = source.split(/\r?\n/)
  const start = lines.findIndex(line => line.trimEnd() === 'param(')
  if (start < 0) return []

  const params = []
  let mandatory = false
  let validateSet = null

  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i]
    if (/^\)/.test(raw)) break

    // Comments are documentation, not syntax: a `# ...` block between two
    // parameters (upstream uses them liberally) must not break the pairing of an
    // attribute with the declaration that follows it.
    let line = raw.replace(/#.*$/, '').trim()
    if (line.length === 0) continue

    // `[Parameter(Mandatory)]` marks a required parameter; the explicit
    // `[Parameter(Mandatory=$false)]` form appears just as often and must not be
    // read as required, so the value is inspected rather than the word.
    //
    // The attribute and its declaration may share one line —
    // `[Parameter(Mandatory)][string]$OutputDir,` is common upstream. Continuing
    // unconditionally here would drop that declaration *and* leave the mandatory
    // flag armed for the next one, marking an unrelated parameter as required. So
    // the flag is recorded and the attribute is stripped, letting the line fall
    // through to the declaration match when it carries a name.
    const attributeMatch = line.match(/\[Parameter\(([^)]*)\)\]/)
    if (attributeMatch) {
      mandatory = /Mandatory\s*(=\s*\$true)?\s*(,|$)/i.test(attributeMatch[1])
        && !/Mandatory\s*=\s*\$false/i.test(attributeMatch[1])
      line = line.replace(/\[Parameter\([^)]*\)\]/g, '').trim()
      if (!/\$[A-Za-z]/.test(line)) continue
    }

    // `[ValidateSet(...)]` may span lines and may share its line with the
    // declaration; either way the collected set applies to that declaration.
    const setMatch = line.match(/\[ValidateSet\(([\s\S]*?)\)\]/)
    if (setMatch) {
      validateSet = [...setMatch[1].matchAll(/"([^"]*)"/g)].map(m => m[1])
      line = line.replace(/\[ValidateSet\([\s\S]*?\)\]/g, '').trim()
      if (!/\$[A-Za-z]/.test(line)) continue
    }

    // A declaration line: optional type attributes, then `$Name`, optionally with
    // a default, optionally followed by a comment.
    const decl = line.match(/(?:\[[^\]]*\]\s*)*\$([A-Za-z][A-Za-z0-9]*)\s*(?:=\s*(.+?))?\s*,?\s*$/)
    if (decl) {
      const [, name, rawDefault] = decl
      params.push({
        name,
        type: schemaType(line),
        mandatory,
        hasDefault: rawDefault !== undefined,
        default: rawDefault === undefined ? null : rawDefault.trim(),
        validateSet,
      })
      mandatory = false
      validateSet = null
    }
  }
  return params
}

/**
 * Map a PowerShell parameter's declared type onto a JSON Schema type.
 *
 * PowerShell coerces `"7"` to `7` for an `[int]` parameter, so declaring these as
 * strings would still *work* — but the schema is what a model reads before it
 * chooses a value, and `"30"` and `30` imply different things to it. Only
 * `string`, `boolean` and `number` are emitted: everything else (arrays, custom
 * types, `[hashtable]`) is left as `string`, because the vendored scripts accept
 * those as free-form JSON and a wrong narrow type would reject a valid call.
 *
 * @param line - the declaration line, with attributes intact.
 * @returns `'boolean'`, `'number'` or `'string'`.
 */
function schemaType(line) {
  if (/\[switch\]/i.test(line)) return 'boolean'
  if (/\[(int|long|int32|int64|uint|uint32|uint64|double|decimal|float|single|byte|sbyte|short)\]/i.test(line)) {
    return 'number'
  }
  return 'string'
}

/**
 * Crude independent scan of a `param()` block, used as a cross-check.
 *
 * `--diff` compares the catalog against `parseParams`, so it cannot detect a bug
 * *inside* `parseParams`: both sides move together. A real incident proved this —
 * the parser silently dropped `[Parameter(Mandatory)][string]$Name,` declarations
 * and mis-armed the flag on the next parameter, and `--diff` reported a clean bill
 * of health for 13 broken tools.
 *
 * This scan is deliberately naive — it takes every `$Name` between `param(` and
 * the closing `)` — so it agrees with the parser only when the parser is complete.
 * It is not a contract: attribute lines carry `$true`/`$false`, which are values
 * rather than parameters, so those are filtered out.
 *
 * @param source - the script's text.
 * @returns the names the crude scan found, in order.
 */
export function scanParamNames(source) {
  const lines = source.split(/\r?\n/)
  const start = lines.findIndex(line => line.trimEnd() === 'param(')
  if (start < 0) return []

  const names = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\)/.test(lines[i])) break
    const code = lines[i].replace(/#.*$/, '')
    // `$true` / `$false` are PowerShell literals in attribute values, not names.
    for (const match of code.matchAll(/\$([A-Za-z][A-Za-z0-9]*)/g)) {
      const name = match[1]
      if (name === 'true' || name === 'false' || name === 'null') continue
      names.push(name)
    }
  }
  return [...new Set(names)]
}

// --- CLI ---------------------------------------------------------------------
// Guarded so the module can be imported for `parseParams` without also running
// the report: `undescribed.mjs` and `gen-params.mjs` both import it.
const isMain = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href

if (isMain) {
  const argv = process.argv.slice(2)
  const asJson = argv.includes('--json')
  const diffOnly = argv.includes('--diff')

  const contracts = {}
  const oracleMismatches = []
  for (const dir of readdirSync(SKILLS).sort()) {
    const skillDir = join(SKILLS, dir)
    if (!statSync(skillDir).isDirectory()) continue
    const script = entryScript(skillDir, dir)
    if (script === null) continue
    const source = readFileSync(script, 'utf8')
    contracts[dir] = { script, params: parseParams(source) }

    // Cross-check the parser against the crude scan. A disagreement means the
    // parser is wrong or incomplete, which is precisely what a comparison against
    // its own output can never reveal.
    const parsed = new Set(contracts[dir].params.map(p => p.name))
    const scanned = scanParamNames(source)
    const dropped = scanned.filter(name => !parsed.has(name))
    if (dropped.length > 0) oracleMismatches.push({ skill: dir, dropped })
  }

  if (asJson) {
    console.log(JSON.stringify(contracts, null, 2))
    process.exit(0)
  }

  if (diffOnly) {
    let gaps = 0

    if (oracleMismatches.length > 0) {
      console.log('PARSE FAILURES — the parser dropped declarations the scan found:')
      for (const mismatch of oracleMismatches) {
        console.log(`  ${mismatch.skill}: ${mismatch.dropped.join(', ')}`)
      }
      console.log('')
      gaps += oracleMismatches.length
    }

    for (const spec of TOOLS) {
      const skill = spec.skill ?? spec.script.replace(/\.ps1$/, '')
      const contract = contracts[skill]
      if (!contract) continue
      const declared = new Set(Object.keys(spec.parameters))
      const missing = contract.params.filter(p => !declared.has(p.name)).map(p => p.name)
      const extra = [...declared].filter(name => !contract.params.some(p => p.name === name))
      if (missing.length > 0 || extra.length > 0) {
        gaps += 1
        console.log(`${spec.name} (${skill})`)
        if (missing.length > 0) console.log(`  not in catalog: ${missing.join(', ')}`)
        if (extra.length > 0) console.log(`  not in script:  ${extra.join(', ')}`)
      }
    }
    console.log(`\n${gaps} of ${TOOLS.length} tools disagree with their script`)
    process.exit(gaps > 0 ? 1 : 0)
  }

  for (const [skill, contract] of Object.entries(contracts)) {
    const names = contract.params.map(p => `${p.name}${p.mandatory ? '*' : ''}`).join(', ')
    console.log(`${skill.padEnd(20)} ${contract.script.padEnd(24)} ${names}`)
  }
  console.log('\n* = Mandatory')
}
