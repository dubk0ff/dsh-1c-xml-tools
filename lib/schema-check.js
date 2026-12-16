/**
 * Checks for a DataCompositionSchema that a 1C report will run.
 *
 * The platform's own validator answers a different question: does this file match
 * the dump format. It cannot answer whether the report will *produce* anything —
 * a schema can be valid XML and still fail at run time because the query uses
 * `&Параметр` that was never declared, or because the schema was written into the
 * template's metadata file instead of its body.
 *
 * Findings are separated by how certain they are, and that separation was
 * calibrated on 1201 production schemas from an ERP dump — every one of them ships
 * and works, so anything reported against them is a false positive:
 *
 * - **Errors** are defects that are certainly wrong whatever else the schema holds.
 *   They block delivery.
 * - **Warnings** are doubts. DCS resolves a name against its dataset's query
 *   aliases, calculated fields, totals, path prefixes and run-time computed
 *   suffixes — rules this module does not model — so a doubt must not block.
 *
 * Two facts from that calibration are load-bearing and easy to get wrong:
 *
 * - **1C identifiers are case-insensitive.** `&СтавкаТекущегоналога` and
 *   `СтавкаТекущегоНалога` are the same parameter, so every comparison here folds
 *   case.
 * - **A table alias shadows a metadata kind.** `Документ.Ссылка` inside a query
 *   whose source is aliased `КАК Документ` is a field path, not the document kind;
 *   reading it as metadata invents objects that do not exist.
 *
 * Nothing here executes the query.
 *
 * @module dsh-1c-erf-skd/schema-check
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { findAll, findFirst, parseXml, textOf } from './xml.js'

/**
 * Letter classes for a 1C identifier.
 *
 * JavaScript's `\w` matches ASCII only, so `&МинЦена` would be read as `&М` and
 * `Справочник.Номенклатура` as `Справочник.Н`. The classes are spelled out for
 * that reason.
 */
const ID_START = 'A-Za-zА-Яа-яЁё_'
const ID_REST = 'A-Za-zА-Яа-яЁё0-9_'

/** `&Имя` — a query parameter reference. */
const PARAMETER_REFERENCE = new RegExp(`&([${ID_START}][${ID_REST}]*)`, 'g')

/**
 * `[Что-то.Имя] КАК Псевдоним`.
 *
 * The left side is optional: a query may alias an expression that ends in `))`,
 * as in `ЗНАЧЕНИЕ(Перечисление.ABCКлассификация.НеКлассифицирован)) КАК ABC`.
 * Requiring it dropped every such alias and made correct fields look unselected.
 * When it is present, its first segment distinguishes a table alias from a field
 * alias.
 */
const ALIAS_WITH_SOURCE = new RegExp(
  `(?:([${ID_START}][${ID_REST}]*(?:\\s*\\.\\s*[${ID_START}][${ID_REST}]*)?)\\s+)?(?:КАК|AS)\\s+([${ID_START}][${ID_REST}]*)`,
  'gi',
)

/** `Вид.Имя` — a candidate metadata table reference. */
const TABLE_REFERENCE = new RegExp(
  `([${ID_START}][${ID_REST}]*)\\s*\\.\\s*([${ID_START}][${ID_REST}]*)`,
  'g',
)

/** The 1C query language's table kinds and the configuration element naming each. */
const QUERY_KINDS = {
  Справочник: 'Catalog',
  Документ: 'Document',
  РегистрНакопления: 'AccumulationRegister',
  РегистрСведений: 'InformationRegister',
  РегистрБухгалтерии: 'AccountingRegister',
  РегистрРасчета: 'CalculationRegister',
  ПланСчетов: 'ChartOfAccounts',
  ПланВидовХарактеристик: 'ChartOfCharacteristicTypes',
  ПланВидовРасчета: 'ChartOfCalculationTypes',
  БизнесПроцесс: 'BusinessProcess',
  Задача: 'Task',
  ПланОбмена: 'ExchangePlan',
  Перечисление: 'Enum',
  Отчет: 'Report',
  Обработка: 'DataProcessor',
  ЖурналДокументов: 'DocumentJournal',
  КритерийОтбора: 'FilterCriterion',
}

/**
 * The root element of a template's metadata file, which is the file a schema is
 * mistakenly written into. It is the one wrong root worth failing on, because it
 * produces an ERF that builds and then will not open.
 */
const TEMPLATE_METADATA_ROOT = 'MetaDataObject'

/**
 * Name spaces DCS provides itself, which no field declaration introduces.
 *
 * A settings selection may reference `СистемныеПоля.НомерПоПорядкуВГруппировке` or
 * `ПользовательскиеПоля.Поле1` — both are available in every schema, and reporting
 * them as undeclared produced most of the warnings during calibration on production
 * schemas.
 */
const SYSTEM_NAMESPACES = new Set(['системныеполя', 'пользовательскиеполя', 'параметрыданных'])

/** How many names of one kind to print before summarising. */
const LIST_CAP = 6

/**
 * A finding: one defect or one thing worth a second look.
 * @typedef {object} Finding
 * @property {string} code - stable identifier, for tests and for quoting.
 * @property {string} message - what is wrong, naming the offending value.
 */

/**
 * Fold an identifier for comparison. 1C does not distinguish case in names.
 * @param value - identifier as written.
 * @returns the lower-cased identifier.
 */
function fold(value) {
  return value.toLowerCase()
}

/**
 * Read the object names a configuration dump declares, grouped by element kind.
 *
 * `ChildObjects` in the root `Configuration.xml` is the catalogue: one
 * `<Catalog>Имя</Catalog>` per object. That answers "does this catalog exist"
 * without opening every object file. It does not see extensions, which live in
 * separate dumps — a report may legitimately read an extension's object, so a
 * miss here is a warning, never an error.
 *
 * @param configDir - absolute path to the dump root.
 * @returns a map of element kind to a set of folded object names, or `null` when
 *   the directory holds no readable `Configuration.xml`.
 */
export function readConfigurationObjects(configDir) {
  let source
  try {
    source = readFileSync(join(configDir, 'Configuration.xml'), 'utf8')
  } catch {
    return null
  }

  const { root } = parseXml(source.replace(/^\uFEFF/, ''))
  if (root === null) return null

  const childObjects = findFirst(root, 'ChildObjects')
  if (childObjects === undefined) return new Map()

  const byKind = new Map()
  for (const child of childObjects.children) {
    const objectName = textOf(child)
    if (objectName.length === 0) continue
    if (!byKind.has(child.name)) byKind.set(child.name, new Set())
    byKind.get(child.name).add(fold(objectName))
  }
  return byKind
}

/**
 * Split a query's aliases into the ones naming columns and the ones naming tables.
 *
 * A table alias (`Справочник.Номенклатура КАК Товары`) is not a column, and
 * counting it as one reports every query as having an undeclared field. Only the
 * first segment of the aliased source decides, because a metadata kind is the only
 * thing that can precede a table name there.
 *
 * @param query - the query text.
 * @returns `{ fields, tables }`, both sets of folded alias names.
 */
export function queryAliases(query) {
  const fields = new Set()
  const tables = new Set()

  for (const match of query.matchAll(ALIAS_WITH_SOURCE)) {
    const [, source, alias] = match
    const qualifier = source === undefined ? '' : source.split('.')[0].trim()
    if (qualifier in QUERY_KINDS) tables.add(fold(alias))
    else fields.add(fold(alias))
  }

  return { fields, tables }
}

/**
 * Extract the `&Параметр` references a query text uses.
 * @param query - the query text.
 * @returns the parameter names found, in first-use order, as written.
 */
export function queryParameters(query) {
  const names = []
  for (const match of query.matchAll(PARAMETER_REFERENCE)) {
    if (!names.some(name => fold(name) === fold(match[1]))) names.push(match[1])
  }
  return names
}

/**
 * Extract metadata table references from a query text.
 *
 * A `Вид.Имя` pair is returned only when its first segment is a metadata kind that
 * the query does not also use as an alias. That exclusion is essential: ERP report
 * queries routinely alias a source `КАК Документ` and then read `Документ.Ссылка`,
 * which is a field path, not the document kind.
 *
 * @param query - the query text.
 * @returns one entry per distinct reference.
 */
export function queryTableReferences(query) {
  const { fields, tables } = queryAliases(query)
  const aliases = new Set([...fields, ...tables])

  const seen = new Set()
  const references = []
  for (const match of query.matchAll(TABLE_REFERENCE)) {
    const [, russianKind, name] = match
    if (!(russianKind in QUERY_KINDS)) continue
    if (aliases.has(fold(russianKind))) continue
    const key = `${fold(russianKind)}.${fold(name)}`
    if (seen.has(key)) continue
    seen.add(key)
    references.push({ russianKind, element: QUERY_KINDS[russianKind], name })
  }
  return references
}

/**
 * Render a list of names, capped so one defect does not flood the report.
 * @param names - the names to list.
 * @returns a comma-joined string, summarising the remainder.
 */
function listNames(names) {
  const head = names.slice(0, LIST_CAP).join(', ')
  return names.length > LIST_CAP ? `${head} … and ${names.length - LIST_CAP} more` : head
}

/**
 * Check a DataCompositionSchema file.
 *
 * @param options - what to check.
 * @param options.templatePath - absolute path to the schema body (`Ext/Template.xml`).
 * @param options.configDir - optional configuration dump, enabling metadata checks.
 * @returns findings by severity, a count of checks, and whether any error occurred.
 */
export function checkSchema({ templatePath, configDir }) {
  const errors = []
  const warnings = []
  const notices = []
  let checks = 0

  const fail = (code, message) => errors.push({ code, message })
  const warn = (code, message) => warnings.push({ code, message })

  // ---- bytes and encoding --------------------------------------------------
  let bytes
  try {
    bytes = readFileSync(templatePath)
  } catch (error) {
    fail('unreadable', `cannot read ${templatePath}: ${error.message}`)
    return { errors, warnings, notices, checks, ok: false }
  }

  checks += 1
  if (!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
    // The platform writes and expects a BOM; without it some editors read the file
    // as ANSI and the Cyrillic round-trip silently stops working.
    fail('no-bom', 'file does not start with a UTF-8 BOM — the platform writes one, and editors may then misread Cyrillic')
  }

  const source = bytes.toString('utf8').replace(/^\uFEFF/, '')

  // ---- structure -----------------------------------------------------------
  checks += 1
  const { root, problems } = parseXml(source)
  if (problems.length > 0) {
    fail('xml-malformed', `not well-formed XML: ${problems.slice(0, 3).join('; ')}`)
    return { errors, warnings, notices, checks, ok: false }
  }
  if (root === null) {
    fail('xml-no-root', 'document has no single root element')
    return { errors, warnings, notices, checks, ok: false }
  }

  checks += 1
  if (root.name === TEMPLATE_METADATA_ROOT) {
    // The exact mix-up worth failing on: the schema body is `Ext/Template.xml`,
    // while the file beside it is the template's metadata. Writing a schema into
    // the metadata path yields an ERF that builds and then will not open.
    fail('wrong-root', 'this is the template\'s metadata file (<MetaDataObject>), not the schema body — the schema belongs in Templates/<Имя>/Ext/Template.xml')
    return { errors, warnings, notices, checks, ok: false }
  }
  if (root.name !== 'DataCompositionSchema') {
    // Some other template kind (a spreadsheet document, an HTML page, a chart).
    // Pointing the checker at it is a caller mistake, not a defect in a report.
    notices.push({ code: 'not-a-schema', message: `root element is <${root.name}>, so this is not a DataCompositionSchema — nothing to check` })
    return { errors, warnings, notices, checks, ok: true }
  }

  // ---- double escaping -----------------------------------------------------
  // `&amp;amp;` decodes to the literal text `&amp;`, so the query reaches 1C with a
  // stray escape instead of a parameter or comparison operator. XML accepts it, so
  // only an explicit look finds it.
  checks += 1
  for (const pattern of ['&amp;amp;', '&amp;lt;', '&amp;gt;', '&amp;quot;']) {
    if (source.includes(pattern)) {
      fail('double-escaped', `text contains ${pattern} — the value is escaped twice and will reach 1C literally`)
    }
  }

  // ---- the declared name space --------------------------------------------
  // A DCS field carries `dataPath`; the inner `<field>` repeats the expression and
  // carries none, so the two are told apart by that child.
  const fieldElements = findAll(root, 'field').filter(element => findFirst(element, 'dataPath') !== undefined)
  const declaredFields = fieldElements.map(element => textOf(findFirst(element, 'dataPath')))

  const calculatedFields = findAll(root, 'calculatedField').map(element => textOf(findFirst(element, 'dataPath')))
  const totalFields = findAll(root, 'totalField').map(element => textOf(findFirst(element, 'dataPath')))
  const parameterNames = findAll(root, 'parameter').map(element => textOf(findFirst(element, 'name')))

  const datasets = findAll(root, 'dataSet')

  // A schema driven entirely by parameters and area templates has no data sets and
  // no field paths at all — `АнализСчета` in ERP is one, with 149 parameters — so an
  // empty field list is only worth mentioning, never a defect.
  checks += 1
  if (declaredFields.length === 0 && calculatedFields.length === 0 && datasets.length > 0) {
    warn('no-fields', 'the schema declares no field paths, so the report will have nothing to select')
  } else if (datasets.length === 0) {
    notices.push({ code: 'template-only', message: 'schema declares no data sets — a report driven by parameters and area templates, nothing to resolve' })
  }

  // Every name a reference may legitimately reach, folded and including each dotted
  // prefix: `Запас` is a valid grouping because `Запас.Количество` exists.
  const knownNames = new Set()
  const remember = name => {
    if (name.length === 0) return
    const segments = name.split('.')
    for (let i = 1; i <= segments.length; i += 1) knownNames.add(fold(segments.slice(0, i).join('.')))
  }
  for (const name of [...declaredFields, ...calculatedFields, ...totalFields, ...parameterNames]) remember(name)

  // ---- query parameters ↔ declared parameters ----------------------------
  // Exact: `&Имя` either has a `<parameter>` or it does not, and without one the
  // report fails the moment it runs. Comparison folds case, because 1C does.
  const queryTexts = datasets.map(dataset => textOf(findFirst(dataset, 'query'))).filter(text => text.length > 0)
  const declaredParameters = new Set(parameterNames.map(fold))

  checks += 1
  const undeclared = []
  for (const query of queryTexts) {
    for (const name of queryParameters(query)) {
      if (!declaredParameters.has(fold(name)) && !undeclared.some(seen => fold(seen) === fold(name))) {
        undeclared.push(name)
      }
    }
  }
  if (undeclared.length > 0) {
    fail('query-param-undeclared', `the query uses ${undeclared.map(name => `&${name}`).join(', ')} but the schema declares no such parameter — the report fails at run time`)
  }

  // ---- fields ↔ query aliases (advisory) --------------------------------
  // Resolved per dataset. A field is reachable from its own dataset's query
  // aliases, from calculated and total fields, or from another dataset's fields
  // (a linked data set contributes a path). Its *own* dataset's field names are
  // deliberately excluded: counting them made the check vacuous, because every
  // field then resolved against itself and a renamed `dataPath` passed silently.
  checks += 1
  const fieldsByDataset = datasets.map(dataset => new Set(
    findAll(dataset, 'field')
      .map(field => textOf(findFirst(field, 'dataPath')))
      .filter(dataPath => dataPath.length > 0)
      .map(dataPath => fold(dataPath.split('.')[0])),
  ))
  const calculatedHeads = new Set(
    [...calculatedFields, ...totalFields].map(name => fold(name.split('.')[0])),
  )

  /** Every identifier occurring in a query, folded. */
  const wordsOf = query => new Set(
    [...query.matchAll(new RegExp(`[${ID_START}][${ID_REST}]*`, 'g'))].map(match => fold(match[0])),
  )

  const unresolved = []
  datasets.forEach((dataset, index) => {
    const query = textOf(findFirst(dataset, 'query'))
    if (query.length === 0) return
    const { fields: aliases } = queryAliases(query)
    if (aliases.size === 0) return

    // A selected expression with no `КАК` still exposes its trailing identifier as
    // the field name — `Документ.Организация` yields `Организация`. Ignoring that
    // reported correct ERP fields as unresolved, so the query's own identifiers
    // count as known.
    const words = wordsOf(query)

    const elsewhere = new Set()
    fieldsByDataset.forEach((heads, other) => {
      if (other !== index) for (const head of heads) elsewhere.add(head)
    })

    for (const field of findAll(dataset, 'field')) {
      const dataPath = textOf(findFirst(field, 'dataPath'))
      if (dataPath.length === 0) continue
      const head = fold(dataPath.split('.')[0])
      if (aliases.has(head) || calculatedHeads.has(head) || elsewhere.has(head) || words.has(head)) continue
      if (!unresolved.some(seen => fold(seen) === fold(dataPath))) unresolved.push(dataPath)
    }
  })
  if (unresolved.length > 0) {
    warn('field-not-in-query', `field(s) match no alias of their query and no calculated, total or linked field: ${listNames(unresolved)}`)
  }

  // ---- metadata references (advisory) -----------------------------------
  // Only a kind the dump lists can be judged, and a dump does not list an
  // extension's objects; a report may read those. So a miss is a warning.
  if (configDir !== undefined && configDir !== null) {
    checks += 1
    const objects = readConfigurationObjects(configDir)
    if (objects === null) {
      warn('config-unreadable', `no readable Configuration.xml under ${configDir}; metadata references were not checked`)
    } else {
      const missing = []
      for (const query of queryTexts) {
        for (const reference of queryTableReferences(query)) {
          const known = objects.get(reference.element)
          if (known === undefined) continue
          if (!known.has(fold(reference.name))) {
            const label = `${reference.russianKind}.${reference.name}`
            if (!missing.includes(label)) missing.push(label)
          }
        }
      }
      if (missing.length > 0) {
        warn('metadata-missing', `the query reads ${listNames(missing)}, which this dump does not list — verify, or it may live in an extension`)
      }
    }
  } else if (queryTexts.length > 0) {
    notices.push({ code: 'metadata-not-checked', message: 'no configuration dump given, so table references were not verified against metadata' })
  }

  // ---- settings references ------------------------------------------------
  checks += 1
  const fieldRefs = [...new Set(findAll(root, 'dcsset:field').map(textOf))]
  if (fieldRefs.length > 0 && knownNames.size > 0) {
    const unknown = fieldRefs.filter(reference => {
      if (knownNames.has(fold(reference))) return false
      const head = fold(reference.split('.')[0])
      // Names DCS supplies in every schema are never "undeclared".
      if (SYSTEM_NAMESPACES.has(head)) return false
      // A computed suffix such as `Запас.Стоимость.ПроцентВГруппе` is produced by
      // DCS at run time; only an unresolvable head is worth mentioning.
      return !knownNames.has(head)
    })
    if (unknown.length > 0) {
      warn('settings-field-unknown', `settings reference name(s) the schema does not declare: ${listNames(unknown)}`)
    }
  }

  checks += 1
  const parameterRefs = [...new Set(findAll(root, 'dcsset:parameter').map(textOf))]
  if (parameterRefs.length > 0 && declaredParameters.size > 0) {
    const unknown = parameterRefs.filter(reference => !declaredParameters.has(fold(reference)))
    if (unknown.length > 0) {
      fail('settings-param-unknown', `settings reference parameter(s) the schema does not declare: ${listNames(unknown)}`)
    }
  }

  // ---- report shape -------------------------------------------------------
  checks += 1
  const variants = findAll(root, 'settingsVariant')
  if (variants.length === 0 && datasets.length > 0) {
    // A schema without a settings variant opens but shows nothing until one is
    // added by hand, which reads as "the report is broken".
    warn('no-settings-variant', 'schema declares no settings variant — the report will open without a usable presentation')
  }

  return { errors, warnings, notices, checks, ok: errors.length === 0 }
}

/**
 * Format a check result as the report a model reads.
 * @param result - the value returned by {@link checkSchema}.
 * @param templatePath - the file that was checked, for the heading.
 * @returns the report text.
 */
export function formatReport(result, templatePath) {
  const lines = [`=== ${templatePath} ===`, '']

  if (result.errors.length > 0) {
    lines.push(`[ERROR] ${result.errors.length} — blocking, do not deliver`)
    for (const finding of result.errors) lines.push(`  ${finding.code}: ${finding.message}`)
    lines.push('')
  }
  if (result.warnings.length > 0) {
    lines.push(`[WARN] ${result.warnings.length} — advisory, verify before ignoring`)
    for (const finding of result.warnings) lines.push(`  ${finding.code}: ${finding.message}`)
    lines.push('')
  }
  for (const notice of result.notices) lines.push(`[INFO] ${notice.code}: ${notice.message}`)
  if (result.notices.length > 0) lines.push('')

  lines.push(result.ok
    ? `Result: no blocking defects (${result.checks} checks).`
    : `Result: ${result.errors.length} blocking defect(s) in ${result.checks} checks.`)
  lines.push('')
  lines.push('Blocking: XML shape, BOM, double escaping, template-metadata mix-up, undeclared query and settings parameters.')
  lines.push('Advisory: field and settings name resolution, metadata references — DCS resolves names by rules this')
  lines.push('check does not model, so a warning may be legitimate.')
  lines.push('Not checked: query semantics and the dump-format element order — skd_validate and BSL LS cover those.')

  return lines.join('\n')
}