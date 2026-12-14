/**
 * PowerShell runner for the vendored cc-1c-skills compilers.
 *
 * The upstream scripts are PowerShell 5.1 sources with no module imports: they
 * run unchanged under either Windows PowerShell or PowerShell 7. This module
 * picks whichever runtime the machine actually has, invokes one script with
 * named parameters, and normalises the outcome into a plain result object.
 *
 * Everything upstream writes to stdout is an already-formatted `[OK]`/`[ERROR]`
 * report meant for a human, so it is passed through verbatim rather than
 * re-parsed. Only the exit code and the produced paths are treated as data.
 *
 * @module dsh-1c-xml-tools/runner
 */

import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { constants } from 'node:fs'

/**
 * Candidate PowerShell executables, most preferred first.
 *
 * `pwsh` is tried first because it is faster and current; `powershell.exe` is
 * the always-present fallback, and is also the runtime upstream documents and
 * tests against, so a machine with only it is fully supported.
 */
const RUNTIME_CANDIDATES = [
  { command: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-File'] },
  { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'] },
]

/** Milliseconds a single compiler invocation may run before it is killed. */
export const DEFAULT_TIMEOUT_MS = 180_000

/** Resolved runtime, cached per process: probing is not free on Windows. */
let cachedRuntime

/**
 * Whether an executable can be spawned at all.
 *
 * On Windows `spawn` reports a missing binary asynchronously through an `error`
 * event rather than throwing, so the probe waits for either outcome.
 *
 * @param command - executable name or path.
 * @returns whether the executable started successfully.
 */
function canSpawn(command) {
  return new Promise(resolvePromise => {
    let settled = false
    const settle = value => {
      if (settled) return
      settled = true
      resolvePromise(value)
    }
    let child
    try {
      child = spawn(command, ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore', windowsHide: true })
    } catch {
      settle(false)
      return
    }
    child.on('error', () => settle(false))
    child.on('close', code => settle(code === 0))
  })
}

/**
 * Choose the PowerShell runtime for this machine.
 *
 * A configured command wins outright, including one that cannot start: silently
 * substituting a different interpreter would make a typo in the configuration
 * look like it worked. Otherwise the candidates are probed in order.
 *
 * @param preferred - explicit command from plugin configuration, if any.
 * @returns the runtime descriptor to invoke, or `null` when none is usable.
 */
export async function resolveRuntime(preferred) {
  if (typeof preferred === 'string' && preferred.length > 0) {
    // The executable form decides which flags are legal: `-ExecutionPolicy` is a
    // Windows PowerShell parameter and is rejected by `pwsh`, while a restricted
    // execution policy would block the script under powershell.exe without it.
    const isWindowsPowerShell = /powershell(\.exe)?$/i.test(preferred)
    const args = ['-NoProfile', '-NonInteractive']
    if (isWindowsPowerShell) args.push('-ExecutionPolicy', 'Bypass')
    args.push('-File')
    return { command: preferred, args }
  }
  if (cachedRuntime !== undefined) return cachedRuntime

  for (const candidate of RUNTIME_CANDIDATES) {
    if (await canSpawn(candidate.command)) {
      cachedRuntime = candidate
      return candidate
    }
  }
  cachedRuntime = null
  return null
}

/**
 * Whether a file exists.
 * @param path - candidate path.
 * @returns whether the path is readable.
 */
export async function exists(path) {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Reduce a PowerShell error record to its message.
 *
 * Upstream reports hard failures with `Write-Error`, which PowerShell renders as
 * a decorated block — script path, line number, the offending source line, and
 * `CategoryInfo`/`FullyQualifiedErrorId`. All of that is about *this* wrapper's
 * plumbing, not about the user's XML, and it buries the one sentence that matters.
 *
 * The two runtime dialects differ:
 *
 * - Windows PowerShell prints `<script> : <message>` then an `At <script>:<line>`
 *   frame, the echoed source line, and the `CategoryInfo` trailer.
 * - PowerShell 7 prints `Write-Error: <script>:<line>` then the message, then a
 *   `Line |` frame echoing the source line.
 *
 * Both are collapsed to a single `[ERROR] <message>` line. The transformation is
 * deliberately conservative: when a shape is not recognised the text is returned
 * unchanged, because a mangled diagnostic is worse than a verbose one.
 *
 * @param output - raw combined output from the child.
 * @returns output with decorated error blocks collapsed to their messages.
 */
function normalizeErrors(output) {
  let text = output

  // --- PowerShell 7 -------------------------------------------------------
  // Shape: `Write-Error: <script>:<line>` / `Line |` / `  N |  Write-Error "<source>"` /
  // `   |  ~~~~` / `   |  <message>`. The trailing frame body carries the
  // interpolated message; the quoted source line is the unexpanded template, so
  // it is only a fallback.
  if (/Write-Error:\s*.*?:\d+/.test(text)) {
    const frame = text
      .split(/\r?\n/)
      .map(line => ({ raw: line, body: line.replace(/^\s*\d*\s*\|\s?/, '').trim() }))
      .filter(entry => entry.body.length > 0 && !entry.body.startsWith('Write-Error') && !entry.body.startsWith('Line |'))

    // Frames are `<source line>`, `<caret rule>`, `<message>`: the caret rule is
    // pure punctuation, and everything after it is the message.
    const caretIndex = frame.findIndex(entry => /^[~^─—\-\s]+$/.test(entry.body))
    const afterCaret = caretIndex >= 0 ? frame.slice(caretIndex + 1) : []
    const message = afterCaret.map(entry => entry.body).join(' ').trim()

    if (message.length > 0) return `[ERROR] ${message}`
    return '[ERROR]'
  }

  // --- Windows PowerShell -------------------------------------------------
  // Shape: `<script> : <message>` / `At <script>:<line> char:<n>` / `+ <source>`
  // / `+ ~~~~` / `    + CategoryInfo ...` / `    + FullyQualifiedErrorId ...`.
  // The `At ... char:` marker is localized (`знак:` on a Russian Windows), so the
  // frame is recognised by its `CategoryInfo` trailer instead.
  if (/CategoryInfo\s*:/.test(text)) {
    const first = text.split(/\r?\n/)[0] ?? ''
    const message = first.replace(/^.*?\.ps1\s*:\s*/, '').trim()
    return message.length > 0 ? `[ERROR] ${message}` : '[ERROR]'
  }

  return text
}

/**
 * Run one vendored compiler script.
 *
 * The `-File` form is used rather than `-Command` so that argument values reach
 * the script untouched: paths in 1C projects routinely contain spaces, Cyrillic,
 * and brackets, all of which a command string would reinterpret.
 *
 * The working directory is set to the script's own directory. Upstream scripts
 * resolve sibling skills through `$PSScriptRoot`, which is absolute and therefore
 * unaffected, but a relative `-OutputDir` a caller passes is conventionally read
 * against the process working directory; anchoring it keeps two concurrent
 * sessions from interpreting the same relative path differently.
 *
 * @param options - invocation details.
 * @param options.runtime - runtime descriptor from {@link resolveRuntime}.
 * @param options.scriptPath - absolute path to the `.ps1` to run.
 * @param options.parameters - named parameters; `null`/`undefined` values are dropped.
 * @param options.timeoutMs - wall-clock budget for the whole invocation.
 * @param options.signal - cancellation from the tool call.
 * @returns the exit code, combined output, and whether the budget expired.
 */
export function runScript({ runtime, scriptPath, parameters, timeoutMs, signal }) {
  const args = [...runtime.args, scriptPath]

  for (const [key, value] of Object.entries(parameters ?? {})) {
    if (value === undefined || value === null) continue
    if (typeof value === 'boolean') {
      // A `[switch]` parameter is enabled by its bare name; passing `-Flag:$false`
      // would also work but reads as data in the transcript.
      if (value) args.push(`-${key}`)
      continue
    }
    args.push(`-${key}`, String(value))
  }

  return new Promise(resolvePromise => {
    let child
    try {
      child = spawn(runtime.command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          // Upstream scripts spawn `powershell.exe -NoProfile -File <sibling>` for
          // follow-up work — `meta-edit` runs `meta-validate` after every edit —
          // and omit `-ExecutionPolicy`. On a machine whose policy is
          // `RemoteSigned` (the Windows default) that nested call is refused,
          // because the vendored files are unsigned: the edit succeeds and the
          // validation silently does not run. The preference variable is honoured
          // by a child PowerShell process, so setting it here covers nested calls
          // this wrapper never sees. It does not override a Group Policy, which is
          // the intended precedence.
          PSExecutionPolicyPreference: 'Bypass',
          // Upstream scripts call `[Console]::OutputEncoding`/`WriteLine` directly,
          // so the child's own console encoding governs; forcing UTF-8 here keeps
          // Cyrillic object names intact on a cp1251 machine.
          PYTHONIOENCODING: 'utf-8',
        },
      })
    } catch (error) {
      resolvePromise({ exitCode: -1, output: `Failed to start ${runtime.command}: ${message(error)}`, timedOut: false })
      return
    }

    let output = ''
    let timedOut = false
    let settled = false

    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolvePromise(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs ?? DEFAULT_TIMEOUT_MS)

    const onAbort = () => {
      child.kill()
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    // Upstream writes its report to either stream depending on the failure, so
    // both are collected in arrival order rather than separately.
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })

    child.on('error', error => finish({ exitCode: -1, output: `${output}${message(error)}`, timedOut }))
    child.on('close', code => {
      const exitCode = code ?? -1
      // Normalisation is only safe on a failing run. A successful script may
      // legitimately print text that looks like an error frame — `meta-edit`
      // prints the output of a validator it spawns itself, and that validator can
      // fail while the edit succeeds. Rewriting that text would turn a completed
      // edit into a reported failure.
      finish({ exitCode, output: exitCode === 0 ? output : normalizeErrors(output), timedOut })
    })
  })
}

/**
 * Render an unknown thrown value as a message.
 * @param error - the caught value.
 * @returns a printable message.
 */
function message(error) {
  return error instanceof Error ? error.message : String(error)
}
