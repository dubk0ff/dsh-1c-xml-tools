/**
 * Compare a disassembled `.erf` against the sources it was built from.
 *
 * This is the check that catches the failure the whole procedure exists for: the
 * build ran, the file appeared, and the edits are not in it. That happens when the
 * build read a different source directory than the one that was edited, or when an
 * earlier `.erf` was left in place and nothing rebuilt at all. Looking at the
 * timestamps does not settle it; disassembling the artefact does.
 *
 * The comparison is on normalised text, not bytes: the platform rewrites line
 * endings and may re-emit a BOM, and neither means the content differs.
 *
 * @module dsh-1c-erf-skd/tree-compare
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/**
 * Files the platform regenerates on every dump, which carry no source content and
 * are not expected to match a hand-authored tree byte for byte.
 */
const VOLATILE = new Set([
  'ConfigDumpInfo.xml',
  // The platform writes its own version of these on dump; their absence in the
  // source tree is normal.
  'ConfigDumpInfo.bin',
])

/**
 * Walk a directory and return every file's path relative to it.
 *
 * @param root - absolute directory path.
 * @returns sorted relative paths using forward slashes.
 */
export function listFiles(root) {
  const files = []
  const walk = current => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) files.push(relative(root, full).split(sep).join('/'))
    }
  }
  walk(root)
  return files.sort()
}

/**
 * Normalise a file's text for comparison.
 *
 * A BOM, line endings and trailing whitespace are all representation choices the
 * platform makes differently from an editor. Treating them as differences would
 * drown the real ones.
 *
 * @param path - absolute file path.
 * @returns the normalised text.
 */
export function normalizeFile(path) {
  return readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .trimEnd()
}

/**
 * Compare two source trees.
 *
 * @param options - comparison inputs.
 * @param options.dumpDir - the tree disassembled from the built artefact.
 * @param options.sourceDir - the tree the artefact was supposedly built from.
 * @returns per-file findings plus whether the two agree.
 */
export function compareTrees({ dumpDir, sourceDir }) {
  const dumpFiles = listFiles(dumpDir).filter(file => !VOLATILE.has(file.split('/').pop()))
  const sourceFiles = listFiles(sourceDir).filter(file => !VOLATILE.has(file.split('/').pop()))

  const dumpSet = new Set(dumpFiles)
  const sourceSet = new Set(sourceFiles)

  /** Present in the sources but not in the artefact — the edit did not ship. */
  const missingInDump = sourceFiles.filter(file => !dumpSet.has(file))
  /** Present in the artefact but not in the sources — built from something else. */
  const extraInDump = dumpFiles.filter(file => !sourceSet.has(file))

  /** Present in both with different content. */
  const differing = []
  for (const file of sourceFiles) {
    if (!dumpSet.has(file)) continue
    let a
    let b
    try {
      a = normalizeFile(join(sourceDir, file))
      b = normalizeFile(join(dumpDir, file))
    } catch {
      differing.push(file)
      continue
    }
    if (a !== b) differing.push(file)
  }

  return {
    ok: missingInDump.length === 0 && extraInDump.length === 0 && differing.length === 0,
    missingInDump,
    extraInDump,
    differing,
    counts: { dump: dumpFiles.length, source: sourceFiles.length },
  }
}

/**
 * Format a comparison as the report a model reads.
 * @param result - the value returned by {@link compareTrees}.
 * @param dumpDir - where the artefact was disassembled to.
 * @param sourceDir - the sources it was compared against.
 * @returns the report text.
 */
export function formatComparison(result, dumpDir, sourceDir) {
  const lines = [
    '=== artefact vs sources ===',
    `  artefact: ${dumpDir} (${result.counts.dump} files)`,
    `  sources:  ${sourceDir} (${result.counts.source} files)`,
    '',
  ]

  if (result.ok) {
    lines.push('Result: the artefact matches the sources — every edited file reached the binary.')
    return lines.join('\n')
  }

  if (result.missingInDump.length > 0) {
    lines.push(`[ERROR] ${result.missingInDump.length} file(s) exist in the sources but not in the artefact — the edit did not ship:`)
    for (const file of result.missingInDump.slice(0, 20)) lines.push(`  ${file}`)
    if (result.missingInDump.length > 20) lines.push(`  ... and ${result.missingInDump.length - 20} more`)
    lines.push('')
  }
  if (result.differing.length > 0) {
    lines.push(`[ERROR] ${result.differing.length} file(s) differ between the artefact and the sources:`)
    for (const file of result.differing.slice(0, 20)) lines.push(`  ${file}`)
    if (result.differing.length > 20) lines.push(`  ... and ${result.differing.length - 20} more`)
    lines.push('')
  }
  if (result.extraInDump.length > 0) {
    lines.push(`[WARN] ${result.extraInDump.length} file(s) exist in the artefact but not in the sources — it was built from another tree:`)
    for (const file of result.extraInDump.slice(0, 20)) lines.push(`  ${file}`)
    lines.push('')
  }

  lines.push('Result: the artefact does NOT match the sources. Do not deliver it.')
  lines.push('A stale `.erf` from an earlier build is the usual cause: rebuild after confirming -SourceFile points at the edited tree.')
  return lines.join('\n')
}