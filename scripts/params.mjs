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
    const line = raw.replace(/#.*$/, '').trim()
    if (line.length === 0) continue

    // `[Parameter(Mandatory)]` marks a required parameter; the explicit
    // `[Parameter(Mandatory=$false)]` form appears just as often and must not be
    // read as required, so the value is inspected rather than the word.
    const attributeMatch = line.match(/\[Parameter\(([^)]*)\)\]/)
    if (attributeMatch) {
      mandatory = /Mandatory\s*(=\s*\$true)?\s*(,|$)/i.test(attributeMatch[1])
        && !/Mandatory\s*=\s*\$false/i.test(attributeMatch[1])
      continue
    }

    const setMatch = line.match(/\[ValidateSet\(([\s\S]*?)\)\]/)
    if (setMatch) {
      validateSet = [...setMatch[1].matchAll(/"([^"]*)"/g)].map(m => m[1])
      // A declaration may share the line with its attribute, so falling through
      // is correct; only a bare attribute line continues to the next one.
      if (!/\$[A-Za-z]/.test(line)) continue
    }

    // A declaration line: optional `[switch]`/`[string]` type, then `$Name`,
    // optionally with a default, optionally followed by a comment.
    const decl = line.match(/(?:\[[^\]]*\]\s*)*\$([A-Za-z][A-Za-z0-9]*)\s*(?:=\s*(.+?))?\s*,?\s*$/)
    if (decl) {
      const [, name, rawDefault] = decl
      const isSwitch = /\[switch\]/i.test(line)
      params.push({
        name,
        type: isSwitch ? 'boolean' : 'string',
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
  for (const dir of readdirSync(SKILLS).sort()) {
    const skillDir = join(SKILLS, dir)
    if (!statSync(skillDir).isDirectory()) continue
    const script = entryScript(skillDir, dir)
    if (script === null) continue
    contracts[dir] = { script, params: parseParams(readFileSync(script, 'utf8')) }
  }

  if (asJson) {
    console.log(JSON.stringify(contracts, null, 2))
    process.exit(0)
  }

  if (diffOnly) {
    let gaps = 0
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
