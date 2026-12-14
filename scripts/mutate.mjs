/**
 * Mutation check: prove the self-checks can actually fail.
 *
 * A check that passes on broken input is worse than no check, and this bundle has
 * already shipped one — `params.mjs --diff` reported "0 of 73 disagree" while the
 * parser was silently dropping required parameters. So each guard is exercised
 * against a deliberately corrupted copy and must fail.
 *
 * Run with `npm run mutate`. Restores every file it touches.
 *
 * @module dsh-1c-xml-tools/scripts/mutate
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PARSER = join(ROOT, 'scripts', 'params.mjs')
const GENERATED = join(ROOT, 'lib', 'params.generated.js')

/**
 * Run a command and report whether it failed.
 * @param script - script path relative to the package root.
 * @param args - arguments to pass.
 * @returns whether the command exited non-zero.
 */
function fails(script, args = []) {
  try {
    execFileSync(process.execPath, [join(ROOT, script), ...args], { stdio: 'pipe', cwd: ROOT })
    return false
  } catch {
    return true
  }
}

let failures = 0

/**
 * Apply a mutation, assert the guard fails, then restore.
 * @param label - what is being proven.
 * @param file - file to mutate.
 * @param mutate - returns the corrupted text.
 * @param script - script that must now fail.
 * @param args - arguments for that script.
 */
function proves(label, file, mutate, script, args = []) {
  const original = readFileSync(file, 'utf8')
  try {
    writeFileSync(file, mutate(original), 'utf8')
    const detected = fails(script, args)
    console.log(`  ${detected ? 'ok  ' : 'MISS'} ${label}`)
    if (!detected) failures += 1
  } finally {
    writeFileSync(file, original, 'utf8')
  }
}

console.log('mutation checks — each guard must fail on corrupted input:\n')

// The oracle in `--diff` must notice a parser that drops a declaration.
proves(
  'params.mjs --diff detects a parser regression',
  PARSER,
  source => source.replace(
    "      line = line.replace(/\\[Parameter\\([^)]*\\)\\]/g, '').trim()\n      if (!/\\$[A-Za-z]/.test(line)) continue",
    "      line = line.replace(/\\[Parameter\\([^)]*\\)\\]/g, '').trim()\n      continue",
  ),
  'scripts/params.mjs',
  ['--diff'],
)

// `check` must notice a required parameter that the script marks Mandatory.
proves(
  'check.mjs detects required drifting from Mandatory',
  GENERATED,
  source => {
    const start = source.indexOf("'cf-info': {")
    const at = source.indexOf('required:', start)
    const end = source.indexOf(']', at)
    return `${source.slice(0, at)}required: [${source.slice(end)}`
  },
  'scripts/check.mjs',
)

// `check` must notice display metadata that the Plugins page cannot read.
proves(
  'check.mjs detects locale metadata outside "meta"',
  join(ROOT, 'locale', 'ru.json'),
  source => JSON.stringify({ ...JSON.parse(source).meta }),
  'scripts/check.mjs',
)

// `check` must notice a detail document that is not the single image line.
proves(
  'check.mjs detects a malformed detail document',
  join(ROOT, 'docs', 'DETAIL.ru.md'),
  () => '# Заголовок\n\nОбычный текст вместо картинки.\n',
  'scripts/check.mjs',
)

// The generated contracts must stay in step with the scripts: dropping a
// `[ValidateSet]` from the generator would let a model pass a value PowerShell
// refuses, which is how `cf_info`'s `Section` was found to be undocumented.
proves(
  'gen-params --check detects a stale generated file',
  join(ROOT, 'lib', 'params.generated.js'),
  source => source.replace(/    enum: \[[^\]]*\],\n/, ''),
  'scripts/gen-params.mjs',
  ['--check'],
)

console.log(`\n${failures === 0 ? 'all guards can fail' : `${failures} guard(s) passed corrupted input`}`)
process.exit(failures > 0 ? 1 : 0)
