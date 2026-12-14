/**
 * Smoke test for the vendored compilers.
 *
 * Exercises the tools a project uses most, against a throwaway directory: the
 * runtime probe, the argument mapping, and each script's own exit-code contract.
 * Only metadata and data-composition compilation are run end to end, because they
 * need no pre-existing dump; the editing tools are asserted to be present and
 * invocable by their own `-Help`-less error paths rather than against fixtures this
 * package does not ship.
 *
 * @module dsh-1c-xml-tools/scripts/test
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveRuntime, runScript } from '../lib/runner.js'
import { TOOLS } from '../lib/catalog.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * A configuration root minimal enough for the tools that register into
 * `ChildObjects` or verify registration against it.
 */
const MINIMAL_CONFIG = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<MetaDataObject xmlns="http://v8.1c.ru/8.3/MDClasses" xmlns:v8="http://v8.1c.ru/8.1/data/core" version="2.17">',
  '\t<Configuration uuid="11111111-1111-1111-1111-111111111111">',
  '\t\t<InternalInfo/>',
  '\t\t<Properties>',
  '\t\t\t<Name>ТестоваяКонфигурация</Name>',
  '\t\t</Properties>',
  '\t\t<ChildObjects/>',
  '\t</Configuration>',
  '</MetaDataObject>',
].join('\n')

/**
 * Path to a vendored script, in upstream's `assets/skills/<skill>/scripts/` layout.
 * @param skill - upstream skill directory name.
 * @param file - script file name.
 * @returns the absolute path.
 */
function scriptPath(skill, file) {
  return join(ROOT, 'assets', 'skills', skill, 'scripts', file)
}

let passed = 0
let failed = 0

/**
 * Report one assertion.
 * @param condition - whether it held.
 * @param label - what was asserted.
 * @param detail - extra context printed on failure.
 */
function assert(condition, label, detail = '') {
  if (condition) {
    passed += 1
    console.log(`  ok   ${label}`)
  } else {
    failed += 1
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

const runtime = await resolveRuntime(null)
if (runtime === null) {
  console.error('no PowerShell runtime found; skipping (install PowerShell 7 or use Windows PowerShell 5.1)')
  process.exit(0)
}
console.log(`runtime: ${runtime.command}\n`)

const work = await mkdtemp(join(tmpdir(), 'dsh-1c-xml-tools-'))

try {
  // ---- meta-compile: create a catalog in an empty dump ----------------------
  const dumpDir = join(work, 'dump')

  // A dump needs its root `Configuration.xml` for the tools that register into
  // `ChildObjects` or verify registration; `meta-compile` tolerates its absence,
  // `meta-remove` does not.
  await mkdir(join(dumpDir), { recursive: true })
  await writeFile(
    join(dumpDir, 'Configuration.xml'),
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<MetaDataObject xmlns="http://v8.1c.ru/8.3/MDClasses" xmlns:v8="http://v8.1c.ru/8.1/data/core" version="2.17">',
      '\t<Configuration uuid="11111111-1111-1111-1111-111111111111">',
      '\t\t<InternalInfo/>',
      '\t\t<Properties>',
      '\t\t\t<Name>ТестоваяКонфигурация</Name>',
      '\t\t</Properties>',
      '\t\t<ChildObjects/>',
      '\t</Configuration>',
      '</MetaDataObject>',
    ].join('\n'),
    'utf8',
  )

  await writeFile(
    join(work, 'catalog.json'),
    JSON.stringify({
      type: 'Catalog',
      name: 'ТестоваяНоменклатура',
      synonym: 'Тестовая номенклатура',
      attributes: ['Артикул: String(25) | index', 'Цена: Number(15,2)', 'Активен: Boolean'],
      tabularSections: { Товары: ['Номенклатура: CatalogRef.ТестоваяНоменклатура', 'Количество: Number(15,3)'] },
    }),
    'utf8',
  )

  const compiled = await runScript({
    runtime,
    scriptPath: scriptPath('meta-compile', 'meta-compile.ps1'),
    parameters: { JsonPath: join(work, 'catalog.json'), OutputDir: dumpDir },
    timeoutMs: 120_000,
  })
  assert(compiled.exitCode === 0, 'meta-compile exits 0', compiled.output.trim().slice(-300))
  assert(/\[OK\]/.test(compiled.output), 'meta-compile reports OK')

  const catalogXml = join(dumpDir, 'Catalogs', 'ТестоваяНоменклатура.xml')
  const xml = await readFile(catalogXml, 'utf8')
  assert(xml.includes('MDClasses'), 'generated XML declares the MDClasses namespace')
  assert(xml.includes('CatalogRef.ТестоваяНоменклатура'), 'generated XML carries generated types')
  assert(/version="2\.\d+"/.test(xml), 'generated XML declares a format version')
  assert(xml.includes('Тестовая номенклатура'), 'generated XML keeps the Cyrillic synonym')

  const bom = (await readFile(catalogXml)).subarray(0, 3)
  assert(bom[0] === 0xef && bom[1] === 0xbb && bom[2] === 0xbf, 'generated XML starts with a UTF-8 BOM')

  // ---- meta-info: read it back ---------------------------------------------
  const info = await runScript({
    runtime,
    scriptPath: scriptPath('meta-info', 'meta-info.ps1'),
    parameters: { ObjectPath: catalogXml },
    timeoutMs: 120_000,
  })
  assert(info.exitCode === 0, 'meta-info exits 0', info.output.trim().slice(-300))
  assert(/Артикул/.test(info.output), 'meta-info lists the generated attribute')

  // ---- skd-compile: smallest schema that upstream accepts ------------------
  const schemaPath = join(work, 'schema.xml')
  await writeFile(
    join(work, 'skd.json'),
    JSON.stringify({
      dataSets: [
        {
          name: 'НаборДанных1',
          type: 'Query',
          query: 'ВЫБРАТЬ 1 КАК Поле1',
          fields: [{ name: 'Поле1' }],
        },
      ],
    }),
    'utf8',
  )

  const skd = await runScript({
    runtime,
    scriptPath: scriptPath('skd-compile', 'skd-compile.ps1'),
    parameters: { DefinitionFile: join(work, 'skd.json'), OutputPath: schemaPath },
    timeoutMs: 120_000,
  })
  const skdMade = await stat(schemaPath).then(() => true).catch(() => false)
  assert(skd.exitCode === 0 && skdMade, 'skd-compile writes a schema', skd.output.trim().slice(-300))

  // ---- failure path: a bad argument must not report success ----------------
  const bad = await runScript({
    runtime,
    scriptPath: scriptPath('meta-compile', 'meta-compile.ps1'),
    parameters: { JsonPath: join(work, 'does-not-exist.json'), OutputDir: dumpDir },
    timeoutMs: 120_000,
  })
  assert(bad.exitCode !== 0, 'meta-compile fails on a missing definition file')
  assert(/\[ERROR\]/.test(bad.output), 'the failure is reported as [ERROR]', bad.output.trim().slice(0, 200))
  assert(
    !/CategoryInfo|FullyQualifiedErrorId/.test(bad.output),
    'the PowerShell error frame is stripped from the failure text',
  )

  // The message must carry the path the caller passed, not the unexpanded
  // template upstream wrote — that is what distinguishes a useful diagnostic
  // from a frame dump.
  assert(
    bad.output.includes('does-not-exist.json'),
    'the failure names the file the caller passed',
    bad.output.trim().slice(0, 200),
  )

  // ---- wrong parameter name must fail loudly, not silently succeed ---------
  const wrongName = await runScript({
    runtime,
    scriptPath: scriptPath('meta-compile', 'meta-compile.ps1'),
    parameters: { JsonPath: join(work, 'catalog.json'), OutputDir: dumpDir, NotAParameter: 'x' },
    timeoutMs: 120_000,
  })
  assert(wrongName.exitCode !== 0, 'an unknown parameter is rejected rather than ignored')

  // ---- meta-edit: nested auto-validation must actually run -----------------
  // `meta-edit` spawns `meta-validate` itself as `powershell.exe -NoProfile -File`
  // with no execution-policy flag. On a default `RemoteSigned` machine that nested
  // call is refused unless the wrapper sets PSExecutionPolicyPreference, and the
  // failure is invisible in the exit code: the edit succeeds either way.
  const edited = await runScript({
    runtime,
    scriptPath: scriptPath('meta-edit', 'meta-edit.ps1'),
    parameters: {
      ObjectPath: join(dumpDir, 'Catalogs', 'ТестоваяНоменклатура.xml'),
      Operation: 'add-attribute',
      Value: 'Комментарий: String(150) | multiline',
    },
    timeoutMs: 120_000,
  })
  assert(edited.exitCode === 0, 'meta-edit adds an attribute', edited.output.trim().slice(-300))
  assert(
    /Validation OK/.test(edited.output),
    'meta-edit auto-runs meta-validate (needs PSExecutionPolicyPreference)',
    edited.output.trim().slice(-400),
  )

  // A successful run must never be rewritten into an error: the nested validator
  // prints text that resembles an error frame, and rewriting it would report a
  // completed edit as failed.
  assert(
    !edited.output.includes('[ERROR]'),
    'a successful run is not rewritten as an error',
    edited.output.trim().slice(0, 300),
  )

  // ---- meta-remove: DryRun must not delete anything ------------------------
  const dry = await runScript({
    runtime,
    scriptPath: scriptPath('meta-remove', 'meta-remove.ps1'),
    parameters: { ConfigDir: dumpDir, Object: 'Catalog.ТестоваяНоменклатура', DryRun: true },
    timeoutMs: 120_000,
  })
  assert(dry.exitCode === 0, 'meta-remove DryRun exits 0', dry.output.trim().slice(-300))
  assert(
    await stat(join(dumpDir, 'Catalogs', 'ТестоваяНоменклатура.xml')).then(() => true).catch(() => false),
    'meta-remove DryRun leaves the object on disk',
  )

  // ---- every catalog entry resolves to a runnable script -------------------
  // The cheapest way to catch a bad `script`/`skill` pair: presence is checked
  // here, so a renamed file fails the suite rather than the first tool call.
  for (const spec of TOOLS) {
    const skill = spec.skill ?? spec.script.replace(/\.ps1$/, '')
    const p = scriptPath(skill, spec.script)
    assert(await stat(p).then(() => true).catch(() => false), `script present: ${spec.name}`)
  }

  // ---- the extended groups: a real end-to-end run per group ----------------
  // Each writes a self-contained artifact, so none needs a pre-existing dump.

  // cf-init: create a configuration dump from nothing, then validate it.
  // `OutputDir` must be given: without it the script writes to `src/` relative to
  // the process working directory, which would litter whatever directory the test
  // happens to run from.
  const cfDir = join(work, 'cf')
  const cfInit = await runScript({
    runtime,
    scriptPath: scriptPath('cf-init', 'cf-init.ps1'),
    parameters: {
      Name: 'ТестоваяКонфигурация',
      OutputDir: cfDir,
      Version: '1.0.0',
      Vendor: 'Тест',
    },
    timeoutMs: 120_000,
  })
  assert(cfInit.exitCode === 0, 'cf-init exits 0', cfInit.output.trim().slice(-300))
  assert(
    await stat(join(cfDir, 'Configuration.xml')).then(() => true).catch(() => false),
    'cf-init writes Configuration.xml into OutputDir',
  )
  // mxl-compile: a spreadsheet template from the smallest definition. `areas`
  // is required — the whole document is described as named areas of rows.
  const mxlPath = join(work, 'template.xml')
  await writeFile(
    join(work, 'mxl.json'),
    JSON.stringify({
      columns: 2,
      columnWidths: { 1: 30, 2: 15 },
      areas: [
        { name: 'Шапка', rows: [{ cells: ['Показатель', 'Значение'] }] },
        { name: 'Строка', rows: [{ cells: [{ param: 'Показатель' }, { param: 'Значение' }] }] },
      ],
    }),
    'utf8',
  )
  const mxl = await runScript({
    runtime,
    scriptPath: scriptPath('mxl-compile', 'mxl-compile.ps1'),
    parameters: { JsonPath: join(work, 'mxl.json'), OutputPath: mxlPath },
    timeoutMs: 120_000,
  })
  assert(
    mxl.exitCode === 0 && await stat(mxlPath).then(() => true).catch(() => false),
    'mxl-compile writes a template',
    mxl.output.trim().slice(-300),
  )

  // role-compile: a role, which exercises the Rights.xml generator.
  const roleDir = join(work, 'role-dump')
  await mkdir(roleDir, { recursive: true })
  await writeFile(join(roleDir, 'Configuration.xml'), MINIMAL_CONFIG, 'utf8')
  await writeFile(
    join(work, 'role.json'),
    JSON.stringify({ name: 'ТестоваяРоль', synonym: 'Тестовая роль', rights: {} }),
    'utf8',
  )
  const role = await runScript({
    runtime,
    scriptPath: scriptPath('role-compile', 'role-compile.ps1'),
    parameters: { JsonPath: join(work, 'role.json'), OutputDir: roleDir },
    timeoutMs: 120_000,
  })
  assert(role.exitCode === 0, 'role-compile exits 0', role.output.trim().slice(-300))

  // xdto-compile: a package from an XML schema.
  const xsdPath = join(work, 'schema.xsd')
  await writeFile(
    xsdPath,
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:test" xmlns:tns="urn:test" elementFormDefault="qualified">',
      '\t<xs:element name="Сообщение" type="xs:string"/>',
      '</xs:schema>',
    ].join('\n'),
    'utf8',
  )
  const xdtoDir = join(work, 'xdto-dump')
  await mkdir(xdtoDir, { recursive: true })
  await writeFile(join(xdtoDir, 'Configuration.xml'), MINIMAL_CONFIG, 'utf8')
  const xdto = await runScript({
    runtime,
    scriptPath: scriptPath('xdto-compile', 'xdto-compile.ps1'),
    parameters: { XsdPath: xsdPath, OutputDir: xdtoDir, Name: 'ТестовыйПакет' },
    timeoutMs: 120_000,
  })
  assert(xdto.exitCode === 0, 'xdto-compile exits 0', xdto.output.trim().slice(-300))

  // epf-init: the EPF generator, which needs no 1C platform. Its output directory
  // is `SrcDir`, and like cf-init's `OutputDir` it defaults to `src/` relative to
  // the process working directory, so it is always passed explicitly here.
  const epfDir = join(work, 'epf')
  const epf = await runScript({
    runtime,
    scriptPath: scriptPath('epf-init', 'init.ps1'),
    parameters: { Name: 'ТестоваяОбработка', SrcDir: epfDir },
    timeoutMs: 120_000,
  })
  assert(epf.exitCode === 0, 'epf-init exits 0', epf.output.trim().slice(-300))
  assert(
    await stat(join(epfDir, 'ТестоваяОбработка.xml')).then(() => true).catch(() => false),
    'epf-init writes the processor root XML into SrcDir',
  )
} finally {
  await rm(work, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)
