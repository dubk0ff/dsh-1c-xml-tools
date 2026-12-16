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

import { parseParams } from './params.mjs'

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
check(!/skillName:/.test(patch), 'patch does not declare skillName (the skill is registered by code, not by the row)')

check(TOOLS.length === 73, `catalog holds 73 vendored tools (found ${TOOLS.length})`)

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

  // The other direction, and the one that matters: a parameter the script marks
  // `[Parameter(Mandatory)]` must be required in the schema. An earlier parser bug
  // dropped such declarations while leaving the flag armed on the *next*
  // parameter, so tools were advertised as needing the wrong argument — and the
  // comparison above, which only walked `required`, could not see it.
  const skill = spec.skill ?? spec.script.replace(/\.ps1$/, '')
  const scriptFile = join(ROOT, 'assets', 'skills', skill, 'scripts', spec.script)
  if (await exists(scriptFile)) {
    const contract = parseParams(await readFile(scriptFile, 'utf8'))
    const declaredMandatory = contract.filter(p => p.mandatory).map(p => p.name)
    const missingFromRequired = declaredMandatory.filter(name => !(spec.required ?? []).includes(name))
    const extraInRequired = (spec.required ?? []).filter(name => !declaredMandatory.includes(name))
    check(
      missingFromRequired.length === 0,
      `${spec.name}: every Mandatory parameter is required (missing: ${missingFromRequired.join(', ') || 'none'})`,
    )
    check(
      extraInRequired.length === 0,
      `${spec.name}: no required parameter is optional in the script (extra: ${extraInRequired.join(', ') || 'none'})`,
    )
  }

  const scriptPath = join(ROOT, 'assets', 'skills', skill, 'scripts', spec.script)
  if (!(await exists(scriptPath))) failures.push(`${spec.name}: missing assets/skills/${skill}/scripts/${spec.script}`)
}

// Display metadata is what the Plugins page reads, and it is easy to get subtly
// wrong: a locale whose fields sit at the top level instead of under `meta` is
// silently ignored, and the row falls back to the raw package name. So the shape
// is asserted, not just the presence of a file.
for (const [locale, detail] of [['ru.json', 'docs/DETAIL.ru.md'], ['en.json', 'docs/DETAIL.md']]) {
  const path = join(ROOT, 'locale', locale)
  if (!(await exists(path))) {
    failures.push(`missing locale/${locale}`)
    continue
  }
  const parsed = JSON.parse(await readFile(path, 'utf8'))
  const meta = parsed.meta
  if (meta === undefined) {
    failures.push(`locale/${locale}: display metadata must live under "meta", not at the top level`)
    continue
  }
  check(typeof meta.title === 'string' && meta.title.length > 0, `locale/${locale} declares meta.title`)
  check(
    typeof meta.description === 'string' && meta.description.length > 120,
    `locale/${locale} describes the capability in meta.description`,
  )
  // A declared detail document must exist: the docs make a missing file a visible
  // failure rather than a README fallback.
  check(meta.detail === detail, `locale/${locale} points meta.detail at ${detail}`)
  if (typeof meta.detail === 'string') {
    check(await exists(join(ROOT, meta.detail)), `locale/${locale}: ${meta.detail} exists`)
  }
}

// The detail document is exactly one image line; the image sits beside it.
for (const doc of ['docs/DETAIL.md', 'docs/DETAIL.ru.md']) {
  const path = join(ROOT, doc)
  if (!(await exists(path))) {
    failures.push(`missing ${doc}`)
    continue
  }
  const lines = (await readFile(path, 'utf8')).trim().split(/\r?\n/).filter(Boolean)
  check(lines.length === 1, `${doc} is a single image line`)
  const image = lines[0].match(/\]\(([^)]+)\)/)
  check(image !== null, `${doc} embeds an image`)
  if (image !== null) {
    check(await exists(join(ROOT, 'docs', image[1])), `${doc}: ${image[1]} exists beside it`)
  }
}

// The feature image is drawn to the documented canvas and must stay text-free:
// lettering is not localizable and is rejected by the detail page's renderer.
const preview = await readFile(join(ROOT, 'docs', 'preview.svg'), 'utf8')
check(/width="640"\s+height="300"/.test(preview), 'preview.svg is 640x300')
for (const forbidden of ['<text', '<foreignObject', '<script', '<style']) {
  check(!preview.includes(forbidden), `preview.svg avoids ${forbidden}`)
}
for (const file of ['README.md', 'CHANGELOG.md', 'LICENSE', 'icon.svg', 'assets/VENDOR.md']) {
  check(await exists(join(ROOT, file)), `present: ${file}`)
}

const vendor = await readFile(join(ROOT, 'assets', 'VENDOR.md'), 'utf8')
check(/abc5c3dc/.test(vendor), 'VENDOR.md pins the upstream revision')

// Load the plugin first: its `IMPLEMENTED_TOOLS` is what the checks below compare
// against, and registrations are collected from a stubbed context so activation is
// exercised without a running Host.
const registered = []
const providers = []
const stub = {
  tools: { register: tool => registered.push(tool) },
  skills: { registerProvider: factory => { providers.push(factory) } },
  logger: { info() {}, warn() {} },
}
const plugin = await import('../lib/index.js')
const { IMPLEMENTED_TOOLS } = plugin
plugin.apply(stub, {})

// The procedure skill ships with the tools, so its body and the gates it routes to
// are checked here rather than in a separate bundle. A skill that names a tool the
// bundle does not register would send a caller into a dead end.
const procedurePath = join(ROOT, 'skill', 'dsh-1c-erf-skd', 'SKILL.md')
if (await exists(procedurePath)) {
  const body = await readFile(procedurePath, 'utf8')
  check(/^---\nname: dsh-1c-erf-skd\n/.test(body), 'procedure skill frontmatter names it')
  check(/\ndescription: \S/.test(body), 'procedure skill declares a description')
  check(/\nwhenToUse: \S/.test(body), 'procedure skill declares whenToUse')
  for (const gate of IMPLEMENTED_TOOLS) {
    check(body.includes(gate), `procedure skill routes the ${gate} gate`)
  }
  check(/Шаг 3[^\n]*БЛОКИРУЮЩИЙ/.test(body), 'procedure marks step 3 blocking')
  check(/Шаг 6[^\n]*БЛОКИРУЮЩИЙ/.test(body), 'procedure marks step 6 blocking')
  // The trap the procedure exists to prevent.
  check(/Ext\/Template\.xml/.test(body), 'procedure names the schema body path')
  check(/CheckConfig/.test(body), 'procedure addresses the /CheckConfig confusion')
} else {
  failures.push('missing skill/dsh-1c-erf-skd/SKILL.md')
}

check(
  registered.length === TOOLS.length + IMPLEMENTED_TOOLS.length,
  `plugin registers every tool (${registered.length} of ${TOOLS.length + IMPLEMENTED_TOOLS.length})`,
)
for (const gate of IMPLEMENTED_TOOLS) {
  check(registered.some(tool => tool.name === gate), `plugin registers ${gate}`)
}
check(providers.length === 1, 'plugin registers the procedure skill provider')
check(plugin.inject.includes('skills') && plugin.inject.includes('tools'), 'plugin injects skills and tools')

if (notes.length > 0 && process.env.VERBOSE === '1') {
  console.log(notes.join('\n'))
}

if (failures.length > 0) {
  console.error(`check failed (${failures.length}):`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

console.log(`check ok: ${TOOLS.length} vendored tools + ${IMPLEMENTED_TOOLS.length} implemented, ${manifest.version}, upstream abc5c3dc`)
