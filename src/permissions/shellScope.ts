// Accept an intentionally small subset of literal shell words for command-family grants.
// Quoting, expansion, globbing, redirection and compound syntax use exact-call approval.
const nonLiteralCharacter = /[^a-zA-Z0-9_.,/+=:@%\- \t]/
const localArgument = /^[a-zA-Z0-9_.][a-zA-Z0-9_.,/+@%\-]*$/

function isLocalArgument(value: string): boolean {
  return localArgument.test(value) && !value.split('/').includes('..')
}

interface CommandFamily {
  prefix: string
  flags: ReadonlySet<string>
  valueFlags?: ReadonlySet<string>
  positionals?: boolean
  validateValue?: (name: string, value: string) => boolean
}

const commandFamilies: readonly CommandFamily[] = [
  {
    prefix: 'bun test',
    flags: new Set(['--bail', '--coverage', '--only', '--todo']),
    valueFlags: new Set(['--bail', '--timeout', '--test-name-pattern', '-t', '--rerun-each', '--coverage-dir']),
    positionals: true,
    validateValue: (name, value) => name !== '--coverage-dir' || /^(?:\.\/)?coverage(?:\/|$)/.test(value),
  },
  {
    prefix: 'git status',
    flags: new Set(['--short', '-s', '--branch', '-b', '--porcelain', '--long', '--show-stash']),
    positionals: true,
  },
  {
    prefix: 'git log',
    flags: new Set([
      '--oneline', '--graph', '--all', '--decorate', '--no-color', '--stat', '--name-only',
      '--name-status', '--no-ext-diff', '--no-textconv', '--patch', '-p',
    ]),
    valueFlags: new Set(['--max-count', '-n']),
    positionals: true,
  },
  {
    prefix: 'git diff',
    flags: new Set([
      '--cached', '--staged', '--stat', '--shortstat', '--numstat', '--name-only', '--name-status',
      '--check', '--exit-code', '--no-ext-diff', '--no-textconv', '--no-color', '--patch',
      '-p', '-w', '-b', '--ignore-space-at-eol',
    ]),
    valueFlags: new Set(['--unified', '-U']),
    positionals: true,
  },
  {
    prefix: 'docker compose ps',
    flags: new Set(['-a', '--all', '-q', '--quiet', '--no-trunc', '--services']),
    valueFlags: new Set(['--status', '--filter', '--format']),
    positionals: true,
  },
  {
    prefix: 'cargo check',
    flags: new Set([
      '--all-targets', '--all-features', '--all', '--workspace', '--lib', '--release', '--tests',
      '--bins', '--examples', '--benches', '--locked', '--offline', '--frozen', '--no-default-features',
      '-q', '--quiet', '-v', '--verbose',
    ]),
    valueFlags: new Set([
      '-p', '--package', '-F', '--features', '--bin', '--example', '--test', '--bench',
      '-j', '--jobs', '--target', '--message-format',
    ]),
  },
  {
    prefix: 'go test',
    flags: new Set(['-v', '-short', '-race', '-failfast']),
    valueFlags: new Set(['-run', '-count', '-timeout']),
    positionals: true,
  },
  {
    prefix: 'pytest',
    flags: new Set(['-q', '--quiet', '-v', '--verbose', '-x', '--exitfirst', '--collect-only']),
    valueFlags: new Set(['--maxfail', '--tb']),
    positionals: true,
  },
]

/** Finds a literal, token-bounded shell command family whose supported arguments preserve its purpose. */
export function shellPermissionPrefix(command: string): string | undefined {
  if (nonLiteralCharacter.test(command)) return undefined
  const words = command.trim().split(/[ \t]+/)
  const script = words[2]
  if (words[0] === 'npm' && words[1] === 'run' && script && /^[a-zA-Z0-9_][a-zA-Z0-9_.:\-]*$/.test(script) &&
    (words.length === 3 || words[3] === '--' && words.slice(4).every(isLocalArgument))) {
    // Package-script risk assessment still requires its own consent before any scope can apply.
    return `npm run ${script}`
  }
  for (const family of commandFamilies) {
    const prefix = family.prefix.split(' ')
    if (!prefix.every((word, index) => words[index] === word)) continue
    if (supportsArguments(family, words.slice(prefix.length))) return family.prefix
  }
  return undefined
}

function supportsArguments(family: CommandFamily, args: readonly string[]): boolean {
  let options = true
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!
    if (options && argument === '--') {
      options = false
      continue
    }
    if (!options || !argument.startsWith('-')) {
      if (!family.positionals || !isLocalArgument(argument)) return false
      continue
    }

    if (family.flags.has(argument)) continue
    const equals = argument.indexOf('=')
    const name = equals === -1 ? argument : argument.slice(0, equals)
    if (!family.valueFlags?.has(name)) return false
    const value = equals === -1 ? args[++index] : argument.slice(equals + 1)
    if (!value || !isLocalArgument(value) || family.validateValue?.(name, value) === false) return false
  }
  return true
}
