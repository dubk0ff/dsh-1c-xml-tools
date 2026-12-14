/**
 * Refresh the vendored scripts from a local upstream checkout.
 *
 * The scripts are vendored verbatim, so the only supported update is to copy them
 * again from a checkout at the revision you intend to pin. This script performs
 * the copy and reports what changed, but deliberately does not commit anything:
 * the revision recorded in `assets/VENDOR.md` and `CHANGELOG.md` is a decision a
 * human makes after testing.
 *
 * Usage:
 *   node scripts/vendor.mjs --from <path-to-cc-1c-skills-checkout> [--dry-run]
 *
 * @module dsh-1c-xml-tools/scripts/vendor
 */

import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { TOOLS } from '../lib/catalog.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Mirrors upstream's own tree, which the vendored scripts rely on: `meta-edit`
// resolves `meta-validate` through `$PSScriptRoot/../../<skill>/scripts/`.
const TARGET = join(ROOT, 'assets', 'skills')

/**
 * Locate the upstream PowerShell script for one catalog entry.
 *
 * The upstream skill directory and its script file do not always share a name —
 * the `form-remove` skill ships `remove-form.ps1` — so the file is found by
 * listing the skill's `scripts` directory. A directory with exactly one `.ps1`
 * is unambiguous; with several, the catalog's own name is preferred.
 *
 * @param scriptsDir - the upstream skill's `scripts` directory.
 * @param spec - the catalog entry, whose `script` is the vendored name.
 * @returns the absolute path to the upstream script, or `null` when absent.
 */
async function findUpstreamScript(scriptsDir, spec) {
  if (!existsSync(scriptsDir)) return null
  const entries = (await readdir(scriptsDir)).filter(name => name.endsWith('.ps1'))
  if (entries.length === 0) return null
  if (entries.includes(spec.script)) return join(scriptsDir, spec.script)
  return join(scriptsDir, entries[0])
}

/**
 * Read a `--flag value` argument.
 * @param argv - process arguments.
 * @param flag - flag name including dashes.
 * @returns the value, or `null` when absent.
 */
function readFlag(argv, flag) {
  const index = argv.indexOf(flag)
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null
}

const argv = process.argv.slice(2)
const from = readFlag(argv, '--from')
const dryRun = argv.includes('--dry-run')

if (from === null) {
  console.error('usage: node scripts/vendor.mjs --from <cc-1c-skills checkout> [--dry-run]')
  process.exit(2)
}

const sourceRoot = join(from, '.claude', 'skills')
if (!existsSync(sourceRoot)) {
  console.error(`not a cc-1c-skills checkout: ${sourceRoot} does not exist`)
  process.exit(2)
}

await mkdir(TARGET, { recursive: true })

let changed = 0
for (const spec of TOOLS) {
  // The upstream skill directory and its script file do not always share a name:
  // the `form-remove` skill ships `remove-form.ps1`. The catalog records the
  // vendored name, so the upstream file is located by globbing the skill's
  // scripts directory rather than by reconstructing the name.
  const skillName = spec.skill ?? spec.script.replace(/\.ps1$/, '')
  const scriptsDir = join(sourceRoot, skillName, 'scripts')
  const source = await findUpstreamScript(scriptsDir, spec)

  if (source === null) {
    console.error(`  MISSING upstream: ${skillName} (no .ps1 in ${scriptsDir})`)
    continue
  }

  const target = join(TARGET, skillName, 'scripts', spec.script)
  const next = await readFile(source)
  const current = existsSync(target) ? await readFile(target) : null

  if (current !== null && current.equals(next)) {
    console.log(`  same    ${spec.script}`)
    continue
  }

  changed += 1
  console.log(`  ${current === null ? 'add    ' : 'update '} ${spec.script}  <- ${skillName}/scripts/${basename(source)}`)
  if (!dryRun) await copyFile(source, target)
}

// The revision pin is part of the record, so it is refreshed too rather than
// left to drift from the scripts on disk.
const revision = existsSync(join(from, '.git'))
  ? await readFile(join(from, '.git', 'HEAD'), 'utf8').then(text => text.trim()).catch(() => null)
  : null

if (revision !== null && /^[0-9a-f]{40}$/.test(revision) && !dryRun) {
  const vendorPath = join(ROOT, 'assets', 'VENDOR.md')
  const vendor = await readFile(vendorPath, 'utf8')
  const today = new Date().toISOString().slice(0, 10)
  const updated = vendor
    .replace(/(\| Revision \| `)[0-9a-f]{40}(` \|)/, `$1${revision}$2`)
    .replace(/(\| Commit date \| )\d{4}-\d{2}-\d{2}( \|)/, `$1${today}$2`)
  if (updated !== vendor) {
    await writeFile(vendorPath, updated)
    console.log(`\nVENDOR.md: revision -> ${revision.slice(0, 8)}, date -> ${today}`)
  }
}

console.log(`\n${changed} file(s) ${dryRun ? 'would change' : 'changed'}`)
if (changed > 0 && !dryRun) {
  console.log('Next: run `npm run check && npm test`, then update CHANGELOG.md and the README revision.')
}
