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

import { spawn, execFileSync } from 'node:child_process'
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
    const lines = text.split(/\r?\n/)

    // PowerShell wraps the host's error output to the console width, so a long
    // message arrives split across lines and the path it names is cut in half.
    // Taking only the first line therefore reported `File not found: D:/DeepSeek/`
    // for a missing file several directories deeper — the part a caller needs to
    // act on was exactly what got dropped.
    //
    // The traceback marker is localized and its shape varies by host: with
    // `At <script>:<line> char:<n>` in English, and without the `At` word at all
    // when the message above was long enough to be wrapped —
    // `<script>:<line> знак:2` on a Russian Windows. So a line is treated as the
    // frame when it names a `.ps1` with a position, whatever the spelling of the
    // position word, which also covers the English `char:`.
    const frameStart = lines.findIndex((line, index) => index > 0 && (
      /^\s*\+/.test(line)
      || /CategoryInfo\s*:/.test(line)
      || /^\s*At\s/.test(line)
      || /\.ps1:\d+\s+\S+:/.test(line)
    ))
    const messageLines = frameStart < 0 ? lines : lines.slice(0, frameStart)

    // A wrapped line resumes mid-word, so pieces are concatenated rather than
    // space-joined; where PowerShell did break at a space, that space is still in
    // the source text. Only the first line carries the `<script> : ` prefix.
    const message = messageLines
      .join('')
      .replace(/^.*?\.ps1\s*:\s*/, '')
      .trim()

    return message.length > 0 ? `[ERROR] ${message}` : '[ERROR]'
  }

  return text
}

/**
 * Map a Windows code page to the label `Buffer` understands.
 *
 * Node names these after the DOS/Windows code pages rather than the numbers, and
 * some numbers have no alias at all. Only the encodings a PowerShell host
 * realistically uses are listed; anything else falls back to UTF-8, which is the
 * safe choice because it cannot corrupt ASCII.
 */
const CODE_PAGE_ENCODINGS = {
  65001: 'utf8',
  866: 'ibm866',
  1251: 'windows-1251',
  1252: 'windows-1252',
  437: 'ibm437',
}

/** Console encoding, probed once: `chcp` costs a process spawn. */
let cachedConsoleEncoding

/**
 * Determine the encoding a child PowerShell writes its error stream in.
 *
 * The console code page is read from `chcp`, which is the only reliable source:
 * `process.stdout` is a pipe here, not a console, so Node reports no code page of
 * its own. On failure the answer is UTF-8 rather than a guess, because a wrong
 * single-byte decoding would corrupt text that is otherwise fine.
 *
 * @returns a `Buffer` encoding label.
 */
export function consoleEncoding() {
  if (cachedConsoleEncoding !== undefined) return cachedConsoleEncoding

  let codePage = 0
  try {
    const output = execFileSync('chcp', { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const match = output.match(/(\d{3,5})/)
    if (match) codePage = Number(match[1])
  } catch {
    codePage = 0
  }

  cachedConsoleEncoding = CODE_PAGE_ENCODINGS[codePage] ?? 'utf8'
  return cachedConsoleEncoding
}

/**
 * Decode one stderr chunk, choosing the encoding that yields valid text.
 *
 * The error stream's encoding is not fixed, which a single sample cannot show:
 * the vendored scripts set `[Console]::OutputEncoding = UTF8` at startup, so a
 * script that has begun running writes UTF-8 to stderr, while a PowerShell error
 * raised *before* that line — a parameter-binding failure, or `Write-Error` from a
 * `-Command` invocation — is written in the console code page (CP866 here).
 * Assuming either one corrupts the other.
 *
 * UTF-8 is tried first because it is self-validating: its decoder replaces
 * malformed sequences with U+FFFD, and valid UTF-8 multi-byte text produces none.
 * Single-byte text that merely *looks* like valid UTF-8 is possible in principle
 * but does not occur for the ASCII-plus-Cyrillic content these scripts emit, and
 * the fallback catches the case where it does.
 *
 * @param chunk - raw stderr bytes.
 * @param codePage - the console encoding, used when UTF-8 does not fit.
 * @returns the decoded text.
 */
function decodeStderr(chunk, codePage) {
  const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
  const asUtf8 = new TextDecoder('utf8').decode(bytes)
  if (!asUtf8.includes('\uFFFD')) return asUtf8
  return new TextDecoder(codePage).decode(bytes)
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
      // would also work but reads as data in the transcript. Dropping `false` is
      // correct because every `[switch]` in the vendored scripts defaults to off —
      // verified across all 74 scripts, none declares `= $true`.
      if (value) args.push(`-${key}`)
      continue
    }

    // `String(value)` is not a safe coercion here: an array becomes `a,b` with its
    // boundaries gone, an object becomes `[object Object]`, and a number silently
    // changes type. Each of those reaches PowerShell as a plausible-looking string
    // and fails somewhere unrelated, or worse, succeeds with the wrong value. A
    // number is accepted because JSON has one numeric type and the schemas declare
    // `number` for the scripts' `[int]` parameters.
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new TypeError(
        `${key}: expected a string or number, received ${Array.isArray(value) ? 'array' : typeof value}. `
        + 'Pass a single value; a path or a name must be one string.',
      )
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

    // `child.kill()` terminates only the direct child. Several vendored scripts
    // launch detached grandchildren — `web-publish` starts Apache, `db-run` starts
    // the 1C client, `epf-build` a stub builder — and those survive a timeout on
    // their own, holding ports and file locks after this tool has reported failure.
    // Verified by reproducing it: a grandchild was still alive after the budget
    // expired. `taskkill /T` walks the tree, which is what is needed here.
    const terminate = () => {
      if (child.pid === undefined) return
      if (process.platform === 'win32') {
        try {
          execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
          return
        } catch {
          // Falls through: the tree may already be gone, or taskkill unavailable.
        }
      }
      child.kill()
    }

    const timer = setTimeout(() => {
      timedOut = true
      terminate()
    }, timeoutMs ?? DEFAULT_TIMEOUT_MS)

    const onAbort = () => {
      terminate()
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    // The two streams do not share an encoding, and stderr does not even keep one
    // encoding across a single run: a script that has executed its first line
    // writes UTF-8 there, while an error raised before that — a binding failure —
    // is written in the console code page. Both are handled per chunk, so neither
    // corrupts the other.
    child.stdout.setEncoding('utf8')
    const codePage = consoleEncoding()

    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += decodeStderr(chunk, codePage) })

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
