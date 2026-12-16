/**
 * A small, dependency-free XML reader.
 *
 * Node has no XML parser in its standard library, and the bundle must not gain a
 * dependency for this: the documents it reads are configuration dumps produced by
 * one tool, so the subset that matters is well-defined. What is needed is more
 * than well-formedness — the checks compare a query's aliases against the field
 * declarations, and settings references against both — so this builds a minimal
 * element tree rather than only validating.
 *
 * It is deliberately strict about the things that actually break a dump: unclosed
 * tags, mismatched names, unquoted attributes, and raw `&` or `<` in text. It does
 * not implement DTDs, entity declarations, namespace resolution, or schema
 * validation; namespaces are preserved as written, prefix included, because the
 * checks only need to tell `dcsset:field` from `field`.
 *
 * @module dsh-1c-erf-skd/xml
 */

/**
 * @typedef {object} XmlNode
 * @property {string} name - element name exactly as written, prefix included.
 * @property {Record<string, string>} attributes - attribute map, prefix included.
 * @property {XmlNode[]} children - child elements in document order.
 * @property {string} text - concatenated character data directly inside the element.
 */

/**
 * Named HTML entities are not part of XML, and 1C writes none: only the five
 * predefined XML entities and numeric references occur. Anything else is a defect.
 */
const PREDEFINED = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

/**
 * Decode XML entity references in a text fragment.
 *
 * @param raw - text as it appears between tags.
 * @param problems - collector for invalid references.
 * @returns the decoded text.
 */
function decodeEntities(raw, problems) {
  return raw.replace(/&(#x?[0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);|&/g, (match, body) => {
    if (body === undefined) {
      // A bare `&` is the most common hand-editing mistake: in 1C query text a
      // parameter is written `&Имя`, which must reach the file as `&amp;Имя`.
      problems.push('raw "&" in text — escape it as &amp;')
      return match
    }
    if (body.startsWith('#x') || body.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(body.slice(2), 16))
    }
    if (body.startsWith('#')) {
      return String.fromCodePoint(Number.parseInt(body.slice(1), 10))
    }
    if (body in PREDEFINED) return PREDEFINED[body]
    problems.push(`unknown entity &${body};`)
    return match
  })
}

/**
 * Parse an XML document into an element tree.
 *
 * @param source - the document text, BOM already removed.
 * @returns an object with the root node and any problems found.
 */
export function parseXml(source) {
  const problems = []
  /** Stack of open elements; the last entry receives children. */
  const stack = []
  /** Synthetic container so the root can be handled like any other element. */
  const document = { name: '#document', attributes: {}, children: [], text: '' }
  stack.push(document)

  const tagPattern = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g
  let cursor = 0
  let match

  const flushText = upTo => {
    if (upTo <= cursor) return
    const raw = source.slice(cursor, upTo)
    if (raw.trim().length === 0 && raw.length > 0) {
      // Whitespace-only content is structural indentation; it carries no meaning
      // for these checks and is dropped so element text stays comparable.
      return
    }
    stack[stack.length - 1].text += decodeEntities(raw, problems)
  }

  while ((match = tagPattern.exec(source)) !== null) {
    flushText(match.index)

    const [whole, cdata, closeName, openName, rawAttributes, selfClosing] = match
    cursor = match.index + whole.length

    if (whole.startsWith('<!--') || whole.startsWith('<?')) continue

    if (cdata !== undefined) {
      // CDATA is literal: no entity decoding, which is the point of using it.
      stack[stack.length - 1].text += cdata
      continue
    }

    if (closeName !== undefined) {
      const open = stack.pop()
      if (open === undefined || open.name !== closeName) {
        problems.push(`closing </${closeName}> does not match <${open?.name ?? 'nothing'}>`)
        // Recover by treating the close as closing the document so parsing
        // continues; one structural error is reported, not a cascade.
        if (open !== undefined) stack.push(open)
        stack.pop()
        if (stack.length === 0) stack.push(document)
      }
      continue
    }

    const attributes = {}
    const attributePattern = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
    let attribute
    while ((attribute = attributePattern.exec(rawAttributes)) !== null) {
      attributes[attribute[1]] = decodeEntities(attribute[2] ?? attribute[3] ?? '', problems)
    }

    const node = { name: openName, attributes, children: [], text: '' }
    stack[stack.length - 1].children.push(node)

    if (selfClosing !== '/') stack.push(node)
  }

  flushText(source.length)

  if (stack.length > 1) {
    problems.push(`unclosed element <${stack[stack.length - 1].name}>`)
  }

  // A raw `<` that does not start a tag never matched the pattern, so it survived
  // as text; the entity decoder above cannot see it, and it is a hard error.
  if (/<(?![A-Za-z_/!?])/.test(source)) problems.push('raw "<" in text — escape it as &lt;')

  const roots = document.children.filter(node => node.name !== undefined)
  return { root: roots.length === 1 ? roots[0] : null, roots, problems }
}

/**
 * Collect every descendant element with the given name.
 *
 * Matching is on the name as written, so `field` and `dcsset:field` are distinct —
 * which is what the schema checks rely on.
 *
 * @param node - element to search, included in the result when it matches.
 * @param name - element name to collect.
 * @returns the matching elements in document order.
 */
export function findAll(node, name) {
  const found = []
  const walk = current => {
    if (current.name === name) found.push(current)
    for (const child of current.children) walk(child)
  }
  if (node !== null && node !== undefined) walk(node)
  return found
}

/**
 * Find the first descendant with the given name.
 * @param node - element to search.
 * @param name - element name to find.
 * @returns the element, or `undefined`.
 */
export function findFirst(node, name) {
  return findAll(node, name)[0]
}

/**
 * Read an element's trimmed text.
 * @param node - element, or `undefined`.
 * @returns the trimmed text, or an empty string.
 */
export function textOf(node) {
  return node === undefined || node === null ? '' : node.text.trim()
}