/**
 * Report which script parameters lack an authored description.
 *
 * A read-only companion to `gen-params.mjs --check`: it names the gap without
 * rewriting anything, which is what is wanted while the descriptions are still
 * being filled in.
 *
 * @module dsh-1c-xml-tools/scripts/undescribed
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { parseParams } from './params.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS = join(ROOT, 'assets', 'skills')

const { PARAM_DESCRIPTIONS } = await import(
  pathToFileURL(join(ROOT, 'lib', 'param-descriptions.js')).href
)

const gaps = []

for (const skill of readdirSync(SKILLS).sort()) {
  const skillDir = join(SKILLS, skill)
  if (!statSync(skillDir).isDirectory()) continue

  const scriptsDir = join(skillDir, 'scripts')
  let files
  try {
    files = readdirSync(scriptsDir).filter(name => name.endsWith('.ps1'))
  } catch {
    continue
  }
  if (files.length === 0) continue

  const prefix = skill.replace(/^(epf|erf)-/, '')
  const pick = [`${skill}.ps1`, `${prefix}.ps1`, `add-${prefix}.ps1`, `remove-${prefix}.ps1`, 'init.ps1']
    .find(candidate => files.includes(candidate)) ?? files[0]

  for (const parameter of parseParams(readFileSync(join(scriptsDir, pick), 'utf8'))) {
    if (typeof PARAM_DESCRIPTIONS[parameter.name] !== 'string') {
      gaps.push(`${skill}.${parameter.name}`)
    }
  }
}

if (gaps.length === 0) {
  console.log('every script parameter has a description')
  process.exit(0)
}

console.log(gaps.length + ' parameters have no description:')
for (const gap of gaps) console.log('  ' + gap)
process.exit(1)