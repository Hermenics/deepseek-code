// Pipe mode: only when --pipe flag is explicitly passed.
// --json keeps assistant text out of stdout until the final JSON object.
import { parseCliArgs } from './cliArgs.js'

let ARGV: ReturnType<typeof parseCliArgs>
try {
  ARGV = parseCliArgs(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${(error as Error).message}\nRun deepseek --help for usage.\n`)
  process.exit(1)
}
if (ARGV.command === 'pipe') {
  const { default: runPipe } = await import('./pipe.js')
  await runPipe()
  process.exit(Number(process.exitCode ?? 0))
}

// Suppress noisy react-reconciler dev warnings ASAP — before any imports.
// These fire during reconciler initialization and pollute the TUI output.
const _origConsoleError = console.error.bind(console)
const _origConsoleWarn = console.warn.bind(console)
const _SUPPRESSED = [
  'Encountered two children with the same key',
  'Each child in a list should have a unique',
  'Raw mode is not supported',
]
console.error = (...args: unknown[]) => {
  const msg = String(args[0] ?? '')
  if (_SUPPRESSED.some(s => msg.includes(s))) return
  _origConsoleError(...args)
}
console.warn = (...args: unknown[]) => {
  const msg = String(args[0] ?? '')
  if (_SUPPRESSED.some(s => msg.includes(s))) return
  _origConsoleWarn(...args)
}

// Dev logging: redirect stderr + uncaught errors to ~/.deepseek/logs/dev.log
// Also filter out noisy react-reconciler dev warnings from the terminal.
if (process.env.NODE_ENV === 'development') {
  const { chmodSync, constants, createWriteStream, lstatSync, mkdirSync, openSync } = await import('fs')
  const { join } = await import('path')
  const { homedir } = await import('os')
  const logDir = join(homedir(), '.deepseek', 'logs')
  mkdirSync(logDir, { recursive: true, mode: 0o700 })
  chmodSync(logDir, 0o700)
  const logPath = join(logDir, 'dev.log')
  try {
    if (lstatSync(logPath).isSymbolicLink()) throw new Error(`Refusing symbolic-link development log: ${logPath}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const safeOpenFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0)
  const logFd = openSync(logPath, safeOpenFlags, 0o600)
  chmodSync(logPath, 0o600)
  const logStream = createWriteStream(logPath, { fd: logFd, autoClose: true })
  const write = (data: unknown) => logStream.write(`[${new Date().toISOString()}] ${String(data)}\n`)
  const origStderr = process.stderr.write.bind(process.stderr)
  process.stderr.write = (data: unknown, ...args: unknown[]) => {
    const str = String(data)
    // Suppress noisy react-reconciler dev warnings
    if (_SUPPRESSED.some(s => str.includes(s))) {
      write(data)
      return true
    }
    write(data)
    return (origStderr as Function)(data, ...args)
  }
  process.on('uncaughtException', (err) => write(`uncaughtException: ${err.stack ?? err}`))
  process.on('unhandledRejection', (reason) => write(`unhandledRejection: ${reason}`))
}

// Set terminal title
process.title = 'deepseek'
if (process.stdout.isTTY) process.stdout.write('\x1b]0;DeepSeek\x07')

import { useState, useEffect } from 'react'
import { writeSync } from 'fs'
import { loadProjectSession, prepareSessionSwitch } from './sessionTarget.js'
import { resolve } from 'path'
import { createRoot } from '../ink/root.js'
import { CURSOR_HOME, ERASE_SCREEN } from '../ink/termio/csi.js'
import { App, getTrustedUserStatusLineConfig } from '../ui/App.js'
import Box from '../ink/components/Box.js'
import Text from '../ink/components/Text.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { resolveFullscreen, setFullscreenActive } from '../utils/fullscreen.js'
import { ApiKeySetup, loadSavedConfig } from '../ui/setup/ApiKeySetup.js'
import { ResumePicker } from '../ui/setup/ResumePicker.js'
import type { ThemeName, ProviderConfig } from '../types/provider.js'
import { migrateConfigIfNeeded, logout as doLogout } from '../utils/credentials.js'
import { getGlobalPackageManagers } from '../utils/bun-global-package.js'
import { loadAgentConfig, type LoadedAgent } from '../agent/config.js'
import { getLastProjectSession, savedSessionCwd, listSessions, newSessionId, type SessionData } from '../agent/session.js'
import { loadSettingsSnapshot } from '../settings/repository.js'
import type { DeepSeekSettings } from '../settings/types.js'
import { formatExitScreen } from '../utils/exitScreen.js'
import { exitWhenTerminalCloses } from '../utils/terminalLoss.js'
import { auditLog } from '../agent/auditLog.js'
import { cliStyle as chalk } from '../utils/cli-style.js'
import pkg from '../../package.json' with { type: 'json' }

if (ARGV.command === 'doctor') {
  const { formatDoctorReport, runDoctor } = await import('../doctor.js')
  const report = await runDoctor()
  process.stdout.write(`${formatDoctorReport(report, true)}\n`)
  process.exit(report.checks.some(check => !check.ok) ? 1 : 0)
}

if (ARGV.command === 'version') {
  process.stdout.write(`${pkg.version}\n`)
  process.exit(0)
}


if (ARGV.command === 'help') {
  process.stdout.write(`
${chalk.bold.cyan('DeepSeek Code')} ${chalk.dim('· AI coding agent')} ${chalk.dim('v' + pkg.version)}

${chalk.bold('Start')}
  ${chalk.cyan('deepseek')}                         New interactive session
  ${chalk.cyan('deepseek "fix the bug in app.ts"')} Start with a task
  ${chalk.cyan('deepseek -- "--literal prompt"')}   Treat everything after -- as text
  ${chalk.cyan('deepseek agent NAME [MESSAGE]')}     Use a custom agent
  ${chalk.cyan('deepseek --resume [SESSION_ID]')}    Continue a session

${chalk.bold('Explore')}
  ${chalk.cyan('deepseek pods --help')}              Manage your Pods
  ${chalk.cyan('deepseek doctor')}                   Check your setup
  ${chalk.cyan('deepseek update')}                   Update DeepSeek Code
  ${chalk.cyan('deepseek logout')}                   Remove saved credentials

${chalk.bold('Run without the TUI')}
  ${chalk.cyan('echo "task" | deepseek --pipe')}             Run a task from the shell
  ${chalk.cyan('cat file.ts | deepseek --pipe "explain"')}  Include file contents
  ${chalk.cyan('echo "task" | deepseek --pipe --json')}     Print the legacy final JSON result
  ${chalk.cyan('echo "task" | deepseek --pipe --jsonl')}    Emit JSON Lines v1 events
  ${chalk.cyan('cat file.ts | deepseek --pipe --output-schema schema.json "summarize"')}
                                                    Request and validate JSON output

  --json and --jsonl are mutually exclusive. --json keeps the legacy
  { ok, output, tools } success / { ok: false, error } failure object.
  --jsonl writes one JSON object per line with version: 1 and type: start,
  token, tool_call, done, or error.
  Event fields: token(text), tool_call(name), done(ok, output, tools, usage),
  error(ok, error, partialOutput, usage, optional issues).
  --output-schema accepts one local JSON Schema file (max 1,000,000 bytes);
  its complete serialized JSON must fit within 32 KiB. The model is asked for
  one JSON value only, without prose or Markdown; Ajv validates it locally.
  Unsupported keywords and unregistered formats fail schema preflight.
  Only local $ref references are allowed; remote references are not resolved.
  Errors use the selected format and exit with status 1.

${chalk.bold('Inside a session')}  ${chalk.dim('Type / to browse commands')}
  ${chalk.dim('/help  /model  /agent  /plan  /review  /quit')}
`)
  process.exit(0)
}

if (ARGV.command === 'update') {
  const name = pkg.name
  const current = pkg.version
  process.stdout.write(`${chalk.dim('Checking for updates')} ${chalk.cyan(name)}…\n`)
  try {
    const res = await fetch(`https://registry.npmjs.org/${name}/latest`)
    if (!res.ok) throw new Error(`Registry returned ${res.status}`)
    const data = await res.json() as { version: string }
    const latest = data.version
    if (latest === current) {
      process.stdout.write(`${chalk.green('✓')} DeepSeek Code is up to date ${chalk.dim('v' + current)}\n`)
    } else {
      process.stdout.write(`${chalk.dim('Updating')} ${chalk.dim('v' + current)} ${chalk.dim('→')} ${chalk.cyan('v' + latest)}…\n`)
      const { execa } = await import('execa')
      const managers = await getGlobalPackageManagers(name)
      if (managers.length === 2) process.stdout.write(`${chalk.dim('Updating both npm and Bun installations.')}\n`)
      const results = await Promise.all(managers.map(async (pm) => ({
        pm,
        result: await execa(pm, pm === 'bun' ? ['add', '-g', `${name}@${latest}`] : ['install', '-g', `${name}@${latest}`], { reject: false }),
      })))
      for (const { pm, result } of results) if (result.exitCode !== 0) process.stderr.write(`${pm}: ${result.stderr || result.stdout || result.shortMessage}\n`)
      if (results.some(({ result }) => result.exitCode !== 0)) {
        process.stderr.write(`${chalk.red('Update failed.')} See the package manager error above.\n`)
        process.exit(1)
      }
      process.stdout.write(`${chalk.green('✓')} Updated to ${chalk.cyan('v' + latest)}. Restart DeepSeek Code to finish.\n`)
    }
  } catch (e) {
    process.stderr.write(`${chalk.red('Update failed:')} ${(e as Error).message}\n`)
    process.exit(1)
  }
  process.exit(0)
}

// ── deepseek logout ──────────────────────────────────────────────────────────
if (ARGV.command === 'logout') {
  const deleted = await doLogout()
  if (deleted.length > 0) {
    process.stdout.write(`${chalk.green('✓')} Signed out. Removed saved credentials:\n`)
    for (const f of deleted) process.stdout.write(`  ${chalk.dim(f)}\n`)
  } else {
    process.stdout.write(`${chalk.dim('You are already signed out; no credentials were found.')}\n`)
  }
  process.exit(0)
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  process.stderr.write('Interactive mode needs a terminal. Use deepseek --pipe "task" or deepseek --help.\n')
  process.exit(1)
}

const SESSION_ID = newSessionId()
/** Session shown now; the command center can switch it, and the exit screen reports this one. */
let activeSessionId = SESSION_ID
const sessionWrites = { current: Promise.resolve() }

// ── Update check ────────────────────────────────────────────────────────────
{
  const { checkForUpdate, isDismissed } = await import('../utils/update-notifier.js')
  const update = await checkForUpdate()
  if (update && !isDismissed(update.latest)) {
    const { UpdatePrompt } = await import('../ui/setup/UpdatePrompt.js')
    const { renderSync } = await import('../ink/root.js')
    const managers = await getGlobalPackageManagers(pkg.name)
    const choice = await new Promise<'update' | 'skip' | 'dismiss'>((resolve) => {
      const instance = renderSync(
        <UpdatePrompt
          current={update.current}
          latest={update.latest}
          packageManagers={managers}
          onChoice={(c) => { instance.unmount(); resolve(c) }}
        />,
        { exitOnCtrlC: false, patchConsole: false }
      )
    })
    if (choice === 'update') {
      const { execa } = await import('execa')
      process.stdout.write(ERASE_SCREEN + CURSOR_HOME + `Updating to ${update.latest}...\n`)
      if (managers.length === 2) process.stdout.write(`Warning: ${pkg.name} is installed globally with npm and Bun; updating both in parallel.\n`)
      const results = await Promise.all(managers.map(async (pm) => ({
        result: await execa(pm, pm === 'bun' ? ['add', '-g', `${pkg.name}@${update.latest}`] : ['install', '-g', `${pkg.name}@${update.latest}`], { reject: false }),
      })))
      for (const { result } of results) {
        if (result.stdout) process.stdout.write(result.stdout + '\n')
        if (result.stderr) process.stderr.write(result.stderr + '\n')
        else if (result.exitCode !== 0 && !result.stdout) process.stderr.write(result.shortMessage + '\n')
      }
      if (results.some(({ result }) => result.exitCode !== 0)) {
        process.stderr.write('Update failed. Check the errors above.\n')
        process.exit(1)
      } else {
        process.stdout.write(`Updated to ${update.latest}. Restart deepseek to use the new version.\n`)
        process.exit(0)
      }
    } else if (choice === 'dismiss') {
      const { dismissVersion } = await import('../utils/update-notifier.js')
      dismissVersion(update.latest)
    }
  }
}

const podsLifetime = new AbortController()
let openWorkspace: ((requestSignal: AbortSignal) => Promise<string>) | undefined
async function openPods(requestSignal: AbortSignal) {
  const { createPodWorkspace } = await import('../pods/launch.js')
  requestSignal.throwIfAborted()
  podsLifetime.signal.throwIfAborted()
  openWorkspace ??= createPodWorkspace(podsLifetime.signal)
  return openWorkspace(requestSignal)
}

/** Top-level TUI component: loads config and settings, resolves resume/agent options, then shows the resume picker, API key setup or the main `App`. */
function Root() {
  const [ready, setReady] = useState(false)
  const [retry, setRetry] = useState(0)
  const [setupProblem, setSetupProblem] = useState<{ configurationError?: string; needsRepair?: boolean }>({})
  const [checked, setChecked] = useState(false)
  const [theme, setTheme] = useState<ThemeName>('dark')
  const [providerConfig, setProviderConfig] = useState<ProviderConfig | null>(null)
  const [initialAgent, setInitialAgent] = useState<LoadedAgent | null>(null)
  const [initialMessage, setInitialMessage] = useState<string | null>(null)
  const [initialSession, setInitialSession] = useState<SessionData | null>(null)
  const [projectRoot, setProjectRoot] = useState(() => process.cwd())
  const [sessionId, setSessionId] = useState(SESSION_ID)
  const [resumeChoices, setResumeChoices] = useState<SessionData[] | null>(null)
  const [savedLanguage, setSavedLanguage] = useState<string | null>(null)
  const [savedEnchant, setSavedEnchant] = useState<boolean>(false)
  const [initialSettings, setInitialSettings] = useState<DeepSeekSettings>({})
  const [alternateScreen, setAlternateScreen] = useState(false)
  const [workspaceTrusted, setWorkspaceTrusted] = useState(false)

  /** Shows a saved session under its own id, so saves update it in place instead of forking a copy. */
  const openSavedSession = (session: SessionData) => {
    activeSessionId = session.id
    setInitialSession(session)
    setSessionId(session.id)
  }

  useEffect(() => {
    const init = async () => {
      try {
        const { agentName, initialMessage: msg, resumeId } = ARGV
        await migrateConfigIfNeeded()
        const [{ providerConfig: saved, theme: savedTheme, language, enchant, configurationError, needsRepair }, settingsSnapshot] = await Promise.all([
          loadSavedConfig(),
          loadSettingsSnapshot(),
        ])
        const settings = settingsSnapshot.effective
        // Executable status-line commands are trusted only from the user
        // scope. Project/local values are omitted from effective settings by
        // the repository and never enable this flag.
        setWorkspaceTrusted(getTrustedUserStatusLineConfig(settingsSnapshot.levels.user.data) !== undefined)

        setSetupProblem({ configurationError, needsRepair })
        setTheme(savedTheme)
        setInitialSettings(settings)
        // Resolve once, here, rather than in render: the probe can shell out to
        // tmux and builds a fresh cache per call, so running it every render
        // would repeat that work. Publishing to module state is a side effect
        // and belongs in the effect too — and it lands before setChecked(true)
        // below, so the first frame that reads isFullscreenActive() sees it.
        const fullscreen = resolveFullscreen(settings)
        setFullscreenActive(fullscreen.enabled)
        setAlternateScreen(fullscreen.enabled)
        setSavedLanguage(language)
        setSavedEnchant(enchant)
        if (saved) {
          setProviderConfig(saved)
          setReady(true)
        }

        if (ARGV.command === 'resume') {
          const session = resumeId ? await loadProjectSession(resumeId, process.cwd()) : null
          if (session) openSavedSession(session)
          else setResumeChoices(await listSessions(process.cwd()))
        } else if (settings.sessions?.autoResume === 'project-last') {
          const session = await getLastProjectSession(process.cwd())
          if (session) openSavedSession(session)
        }
        const effectiveAgentName = agentName ?? settings.agents?.default
        if (effectiveAgentName) {
          try {
            setInitialAgent(await loadAgentConfig(effectiveAgentName, process.cwd(), { includeUntrusted: true }))
          } catch (error) {
            // With no explicit request the app can show a warning about a missing default.
            if (agentName || msg) {
              writeSync(2, `${(error as Error).message}\nRun deepseek and type /agents to review available agents.\n`)
              cleanExit(1)
              return
            }
          }
        }
        if (msg) setInitialMessage(msg)
      } catch (e) {
        setSetupProblem({ needsRepair: true, configurationError: 'Cannot initialize DeepSeek Code. Check ~/.deepseek/config.json and settings.json.' })
        setReady(false)
        setProviderConfig(null)
      } finally {
        setChecked(true)
      }
    }

    void init()
  }, [retry])

  if (!checked) return null

  if (resumeChoices) {
    return <ResumePicker
      sessions={resumeChoices}
      theme={theme}
      missingId={Boolean(ARGV.resumeId)}
      onSelect={session => { openSavedSession(session); setResumeChoices(null) }}
      onCancel={() => setResumeChoices(null)}
      onExit={() => cleanExit(0)}
    />
  }

  if (!ready) {
    return <ApiKeySetup {...setupProblem} onRetry={() => { setChecked(false); setRetry(value => value + 1) }} onDone={(t, cfg) => { setTheme(t); setProviderConfig(cfg); setReady(true) }} />
  }

  const application = (
    <App
      key={sessionId}
      initialAgent={initialAgent}
      initialMessage={initialMessage}
      theme={theme}
      providerConfig={providerConfig}
      onProviderChange={setProviderConfig}
      initialDirectory={projectRoot}
      onThemeChange={setTheme}
      onLogout={() => { setSetupProblem({}); setInitialMessage(null); setReady(false); setProviderConfig(null) }}
      language={savedLanguage}
      enchant={savedEnchant}
      sessionId={sessionId}
      sessionWrites={sessionWrites}
      onSwitchSession={async (selected, currentDirectory) => {
        await sessionWrites.current
        const { cwd, session, snapshot } = await prepareSessionSwitch(selected, currentDirectory)
        const settings = snapshot.effective
        // Re-check the explicit launch agent before committing the switch. Its file or trust may have changed.
        const launchAgent = ARGV.agentName && resolve(cwd) === resolve(process.cwd())
          ? await loadAgentConfig(ARGV.agentName, cwd, { includeUntrusted: true })
          : null
        const id = session?.id ?? newSessionId()
        activeSessionId = id
        setProjectRoot(cwd)
        setInitialMessage(null)
        setInitialAgent(launchAgent)
        setInitialSettings(settings)
        setWorkspaceTrusted(getTrustedUserStatusLineConfig(snapshot.levels.user.data) !== undefined)
        setTheme(settings.interface?.theme ?? 'dark')
        setSavedLanguage(settings.interface?.language ?? null)
        setSavedEnchant(settings.promptRefiner?.enabled ?? false)
        setInitialSession(session)
        setSessionId(id)
      }}
      initialSession={initialSession}
      headerProvider={providerConfig?.provider ?? 'deepseek'}
      headerAgent={initialAgent?.config.name ?? null}
      initialSettings={initialSettings}
      alternateScreen={alternateScreen}
      workspaceTrusted={workspaceTrusted}
      openPods={openPods}
      onExit={() => cleanExit(0)}
    />
  )
  return alternateScreen
    ? <AlternateScreen><Box flexDirection="column" width="100%" height="100%">{application}</Box></AlternateScreen>
    : application
}

const root = await createRoot({
  exitOnCtrlC: false,
  patchConsole: false,
})
root.render(<Root />)

let exiting = false

// Restore the terminal immediately, then drain the final transcript before
// printing a resume command. A stuck filesystem must not trap the user here.
function cleanExit(code = 0): void {
  if (exiting) return
  exiting = true
  podsLifetime.abort()
  try { root.unmount() } catch { /* The terminal may already be gone. */ }
  const timeout = setTimeout(() => {
    try { writeSync(2, 'Timed out saving the chat. The last turn may be missing.\n') } finally { process.exit(code || 1) }
  }, 3000)
  void sessionWrites.current.finally(() => {
    clearTimeout(timeout)
    try {
      const cwd = savedSessionCwd(activeSessionId)
      writeSync(1, formatExitScreen(cwd ? activeSessionId : null, false, cwd))
    } finally {
      process.exit(code)
    }
  })
}

// Handle clean exit
process.on('SIGINT', () => cleanExit(0))
process.on('SIGTERM', () => cleanExit(0))
if (process.stdin.isTTY) exitWhenTerminalCloses(cleanExit)

/** Stack (or string form) of anything thrown or rejected. */
const describeError = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error)

/**
 * An uncaught exception leaves the app in an unknown state, so exit — but not via
 * the default crash, whose stack is printed inside the alternate screen and wiped
 * when it closes. Restore the terminal first, show the error, record it, exit 1.
 */
function crashExit(error: unknown): void {
  const detail = describeError(error)
  if (!exiting) {
    exiting = true
    podsLifetime.abort()
    try { root.unmount() } catch { /* terminal may be gone */ }
    try { writeSync(2, `\nDeepSeek Code crashed: ${detail}\n`) } catch { /* terminal may be gone */ }
  }
  setTimeout(() => process.exit(1), 1000) // don't let a stuck log write keep a crashed app alive
  void auditLog({ type: 'error', source: 'uncaughtException', message: detail }).finally(() => process.exit(1))
}

process.on('uncaughtException', crashExit)
// Stray rejections were always tolerated in production; keep running, but stop
// hiding them: they land in this session's audit log.
process.on('unhandledRejection', reason => {
  void auditLog({ type: 'error', source: 'unhandledRejection', message: describeError(reason) })
})
