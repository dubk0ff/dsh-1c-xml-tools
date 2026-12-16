/**
 * Behavioural test for the two gates, on generated fixtures.
 *
 * The point of these tools is to fail on bad input, so the test does not merely
 * assert that a valid schema passes: it mutates a valid one in each way that
 * matters and requires the matching finding. A checker that cannot fail is worse
 * than no checker, because it makes a broken report look reviewed.
 *
 * @module dsh-1c-erf-skd/scripts/test
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { checkSchema } from '../lib/schema-check.js'
import { compareTrees } from '../lib/tree-compare.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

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

/** A configuration root whose ChildObjects name the catalog the fixture query reads. */
const CONFIGURATION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<MetaDataObject xmlns="http://v8.1c.ru/8.3/MDClasses" version="2.20">
\t<Configuration uuid="11111111-1111-1111-1111-111111111111">
\t\t<InternalInfo/>
\t\t<Properties><Name>ТестоваяКонфигурация</Name></Properties>
\t\t<ChildObjects>
\t\t\t<Catalog>Номенклатура</Catalog>
\t\t</ChildObjects>
\t</Configuration>
</MetaDataObject>`

/**
 * A schema that passes every check: two aliased fields, a declared parameter the
 * query uses, and a settings variant that selects one of the fields.
 */
const VALID_SCHEMA = `<?xml version="1.0" encoding="UTF-8"?>
<DataCompositionSchema xmlns="http://v8.1c.ru/8.1/data-composition-system/schema"
\t\txmlns:dcsset="http://v8.1c.ru/8.1/data-composition-system/settings"
\t\txmlns:v8="http://v8.1c.ru/8.1/data/core"
\t\txmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
\t<dataSource>
\t\t<name>ИсточникДанных1</name>
\t\t<dataSourceType>Local</dataSourceType>
\t</dataSource>
\t<dataSet>
\t\t<name>НаборДанных1</name>
\t\t<field xsi:type="DataSetFieldField">
\t\t\t<dataPath>Номенклатура</dataPath>
\t\t\t<field>Номенклатура</field>
\t\t</field>
\t\t<field xsi:type="DataSetFieldField">
\t\t\t<dataPath>Артикул</dataPath>
\t\t\t<field>Артикул</field>
\t\t</field>
\t\t<dataSource>ИсточникДанных1</dataSource>
\t\t<query>ВЫБРАТЬ
\tТовары.Ссылка КАК Номенклатура,
\tТовары.Артикул КАК Артикул
ИЗ
\tСправочник.Номенклатура КАК Товары
ГДЕ
\tТовары.Цена &gt; &amp;МинЦена</query>
\t</dataSet>
\t<parameter>
\t\t<name>МинЦена</name>
\t</parameter>
\t<settingsVariant>
\t\t<dcsset:name>Основной</dcsset:name>
\t\t<dcsset:settings>
\t\t\t<dcsset:selection>
\t\t\t\t<dcsset:item xsi:type="dcsset:SelectedItemField">
\t\t\t\t\t<dcsset:field>Номенклатура</dcsset:field>
\t\t\t\t</dcsset:item>
\t\t\t</dcsset:selection>
\t\t</dcsset:settings>
\t</settingsVariant>
</DataCompositionSchema>`

const work = await mkdtemp(join(tmpdir(), 'dsh-1c-erf-skd-'))
const configDir = join(work, 'config')
const schemaDir = join(work, 'schema')
const BOM = '\uFEFF'

/**
 * Write a schema file.
 * @param name - file name inside the schema directory.
 * @param text - the schema text, with or without a BOM prefix.
 * @returns the absolute path written.
 */
async function writeSchema(name, text) {
  const path = join(schemaDir, name)
  await writeFile(path, text.startsWith(BOM) ? text : `${BOM}${text}`, 'utf8')
  return path
}

try {
  await mkdir(configDir, { recursive: true })
  await writeFile(join(configDir, 'Configuration.xml'), `${BOM}${CONFIGURATION_XML}`, 'utf8')
  await mkdir(schemaDir, { recursive: true })

  // ---- a valid schema passes ----------------------------------------------
  const validPath = await writeSchema('valid.xml', VALID_SCHEMA)
  const valid = checkSchema({ templatePath: validPath, configDir })
  assert(valid.ok, 'a valid schema passes', valid.errors.map(e => `${e.code}: ${e.message}`).join(' | '))
  assert(valid.checks >= 8, `the valid run performs the full set of checks (${valid.checks})`)

  // ---- blocking defects ---------------------------------------------------
  // One mutation per check, so a check that stops working names itself instead of
  // hiding behind another. Only the defects that are certainly wrong block.
  const blocking = [
    ['query-param-undeclared', VALID_SCHEMA.replace('&amp;МинЦена', '&amp;ДругойПараметр')],
    ['double-escaped', VALID_SCHEMA.replace('&amp;МинЦена', '&amp;amp;МинЦена')],
    ['xml-malformed', VALID_SCHEMA.replace('</dataSet>', '')],
    [
      'settings-param-unknown',
      VALID_SCHEMA.replace(
        '<dcsset:selection>',
        '<dcsset:parameter>НетТакого</dcsset:parameter><dcsset:selection>',
      ),
    ],
    // The mix-up the procedure exists to prevent: the template's metadata file
    // written where the schema body belongs.
    [
      'wrong-root',
      VALID_SCHEMA
        .replace(/<DataCompositionSchema[\s\S]*?>/, '<MetaDataObject>')
        .replace('</DataCompositionSchema>', '</MetaDataObject>'),
    ],
  ]
  for (const [code, text] of blocking) {
    const path = await writeSchema(`blocking-${code}.xml`, text)
    const result = checkSchema({ templatePath: path, configDir })
    const codes = result.errors.map(finding => finding.code)
    assert(codes.includes(code), `blocks on ${code}`, codes.join(', ') || 'no errors reported')
    assert(!result.ok, `${code} makes the run fail`)
  }

  // ---- advisory findings --------------------------------------------------
  // These may be legitimate in a production schema — DCS resolves names by rules
  // this check does not model — so they must never block. Modelling them as errors
  // reported two dozen false defects on a correct ERP report.
  const advisory = [
    ['field-not-in-query', VALID_SCHEMA.replace('<dataPath>Артикул</dataPath>', '<dataPath>ЛишнееПоле</dataPath>')],
    ['settings-field-unknown', VALID_SCHEMA.replace('<dcsset:field>Номенклатура</dcsset:field>', '<dcsset:field>НетТакого</dcsset:field>')],
    ['metadata-missing', VALID_SCHEMA.replace('Справочник.Номенклатура', 'Справочник.Несуществующий')],
  ]
  for (const [code, text] of advisory) {
    const path = await writeSchema(`advisory-${code}.xml`, text)
    const result = checkSchema({ templatePath: path, configDir })
    const codes = result.warnings.map(finding => finding.code)
    assert(codes.includes(code), `warns on ${code}`, codes.join(', ') || 'no warnings reported')
    assert(result.ok, `${code} does not block`)
  }

  // ---- a missing BOM is a blocking defect ---------------------------------
  const noBomPath = join(schemaDir, 'no-bom.xml')
  await writeFile(noBomPath, VALID_SCHEMA, 'utf8')
  const noBom = checkSchema({ templatePath: noBomPath, configDir })
  assert(noBom.errors.some(finding => finding.code === 'no-bom'), 'detects a missing BOM')

  // ---- a non-schema template is not a defect ------------------------------
  // `Templates/` also holds spreadsheet documents and HTML pages; pointing the
  // checker at one is a caller mistake, not a broken report. Calibration found 555
  // such files in one ERP dump, and failing on them was pure noise.
  const notSchemaPath = await writeSchema('not-schema.xml', VALID_SCHEMA.replace(/<DataCompositionSchema[\s\S]*?>/, '<document>').replace('</DataCompositionSchema>', '</document>'))
  const notSchema = checkSchema({ templatePath: notSchemaPath, configDir })
  assert(
    notSchema.ok && notSchema.notices.some(notice => notice.code === 'not-a-schema'),
    'a non-schema template is reported as nothing to check, not as a defect',
  )

  // ---- a parameter-only schema has no data sets ---------------------------
  // `АнализСчета` in ERP is one: 149 parameters, no data sets, no field paths.
  // Reporting it as fieldless was a false positive until calibration.
  const templateOnlyPath = await writeSchema(
    'template-only.xml',
    VALID_SCHEMA.replace(/<dataSet>[\s\S]*<\/dataSet>/, '').replace(/<parameter>[\s\S]*<\/parameter>/, ''),
  )
  const templateOnly = checkSchema({ templatePath: templateOnlyPath, configDir })
  assert(
    templateOnly.ok && templateOnly.notices.some(notice => notice.code === 'template-only'),
    'a schema with no data sets is recognised, not failed',
  )

  // ---- Cyrillic names and case folding ------------------------------------
  // 1C identifiers are case-insensitive: `&МинЦена` and `МинЦЕНА` are the same
  // parameter. A case-sensitive comparison invented an undeclared parameter on a
  // production ERP schema.
  const caseFoldPath = await writeSchema('case-fold.xml', VALID_SCHEMA.replace('&amp;МинЦена', '&amp;МИНЦЕНА'))
  const caseFold = checkSchema({ templatePath: caseFoldPath, configDir })
  assert(
    caseFold.ok,
    'a parameter written in different case is recognised',
    caseFold.errors.map(e => e.message).join(' | '),
  )

  // The identifier patterns are spelled out because `\w` is ASCII-only; a
  // truncation would turn `&МинЦена` into `&М`.
  const cyrillic = checkSchema({ templatePath: validPath, configDir })
  assert(
    !cyrillic.errors.some(finding => finding.message.includes('&М ')),
    'Cyrillic parameter names are read whole',
  )

  // ---- comparing an artefact against its sources --------------------------
  const sourceDir = join(work, 'src', 'Отчёт')
  const dumpDir = join(work, 'dump')
  for (const dir of [sourceDir, join(dumpDir, 'Отчёт')]) {
    await mkdir(join(dir, 'Ext'), { recursive: true })
    await writeFile(join(dir, 'Отчёт.xml'), `${BOM}<Report/>\r\n`, 'utf8')
    await writeFile(join(dir, 'Ext', 'ObjectModule.bsl'), 'Функция Тест() Экспорт\r\nКонецФункции\r\n', 'utf8')
  }

  const matching = compareTrees({ dumpDir, sourceDir: join(work, 'src') })
  assert(matching.ok, 'identical trees compare equal', JSON.stringify(matching))

  // Line endings and BOM differ between an editor and the platform; that is not a
  // difference in content and must not fail the gate.
  await writeFile(
    join(dumpDir, 'Отчёт', 'Ext', 'ObjectModule.bsl'),
    '<Report/>\nФункция Тест() Экспорт\nКонецФункции',
    'utf8',
  )
  const editedBody = compareTrees({ dumpDir, sourceDir: join(work, 'src') })
  assert(!editedBody.ok && editedBody.differing.length > 0, 'a changed module is reported as differing')

  // Restore, then remove a file from the artefact: the classic stale build.
  await writeFile(
    join(dumpDir, 'Отчёт', 'Ext', 'ObjectModule.bsl'),
    'Функция Тест() Экспорт\nКонецФункции\n',
    'utf8',
  )
  await rm(join(dumpDir, 'Отчёт', 'Отчёт.xml'))
  const stale = compareTrees({ dumpDir, sourceDir: join(work, 'src') })
  assert(
    !stale.ok && stale.missingInDump.includes('Отчёт/Отчёт.xml'),
    'a file missing from the artefact is reported',
    JSON.stringify(stale),
  )
} finally {
  await rm(work, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed > 0 ? 1 : 0)