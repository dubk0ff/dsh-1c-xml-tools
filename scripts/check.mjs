/**
 * Structural check for the bundle.
 *
 * Verifies the manifest, the patch file, and that every catalog entry has its
 * vendored script, without running any of them. Run before publishing so a
 * renamed script cannot ship as a tool that fails on first use.
 *
 * @module dsh-1c-xml-tools/scripts/check
 */

import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { TOOLS } from '../lib/catalog.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const failures = []
const notes = []

/**
 * Record a check outcome.
 * @param condition - whether the check passed.
 * @param message - description shown on failure.
 */
function check(condition, message) {
  if (condition) notes.push(`  ok   ${message}`)
  else failures.push(message)
}

/**
 * Whether a path exists.
 * @param path - candidate path.
 * @returns whether the path is present.
 */
async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const manifest = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
check(manifest.name === 'dsh-1c-xml-tools', 'package.json name')
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json declares dsh.bundle.patch')
check(typeof manifest.version === 'string' && /^\d+\.\d+\.\d+$/.test(manifest.version), 'package.json version is semver')
check(manifest.engines?.node !== undefined, 'package.json declares an engines.node floor')

const patch = await readFile(join(ROOT, 'cordis.patch.yml'), 'utf8')
check(/^-\s*insert:/m.test(patch), 'patch uses the insert wrapper')
check(new RegExp(`^\\s*name:\\s*${manifest.name}\\s*$`, 'm').test(patch), 'patch name matches the package name')
check(!/skillName:/.test(patch), 'patch does not declare skillName (this bundle registers tools, not a skill)')

check(TOOLS.length === 73, `catalog holds 73 tools (found ${TOOLS.length})`)

const names = new Set()
for (const spec of TOOLS) {
  if (names.has(spec.name)) failures.push(`duplicate tool name: ${spec.name}`)
  names.add(spec.name)

  check(/^[a-z][a-z0-9_]*$/.test(spec.name), `tool name is snake_case: ${spec.name}`)
  check(spec.description.length > 80, `${spec.name} has a substantive description`)
  check(Array.isArray(spec.required), `${spec.name} declares a required list`)
  check(
    (spec.required ?? []).every(key => key in spec.parameters),
    `${spec.name} required keys exist in parameters`,
  )

  const skill = spec.skill ?? spec.script.replace(/\.ps1$/, '')
  const scriptPath = join(ROOT, 'assets', 'skills', skill, 'scripts', spec.script)
  if (!(await exists(scriptPath))) failures.push(`${spec.name}: missing assets/skills/${skill}/scripts/${spec.script}`)
}

for (const [locale, required] of [['ru.json', 'Компиляторы'], ['en.json', 'compilers']]) {
  const path = join(ROOT, 'locale', locale)
  if (!(await exists(path))) {
    failures.push(`missing locale/${locale}`)
    continue
  }
  const text = await readFile(path, 'utf8')
  check(text.includes(required), `locale/${locale} has content`)
  const parsed = JSON.parse(text)
  const localized = Object.keys(parsed.tools ?? {})
  check(
    localized.length === TOOLS.length && TOOLS.every(spec => localized.includes(spec.name)),
    `locale/${locale} covers every tool`,
  )
}

for (const file of ['README.md', 'CHANGELOG.md', 'LICENSE', 'icon.svg', 'assets/VENDOR.md']) {
  check(await exists(join(ROOT, file)), `present: ${file}`)
}

const vendor = await readFile(join(ROOT, 'assets', 'VENDOR.md'), 'utf8')
check(/abc5c3dc/.test(vendor), 'VENDOR.md pins the upstream revision')

if (notes.length > 0 && process.env.VERBOSE === '1') {
  console.log(notes.join('\n'))
}

if (failures.length > 0) {
  console.error(`check failed (${failures.length}):`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

console.log(`check ok: ${TOOLS.length} tools, ${manifest.version}, upstream abc5c3dc`)
