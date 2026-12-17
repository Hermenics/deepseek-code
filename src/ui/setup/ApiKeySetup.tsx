import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import { useContext, useState, useEffect, useRef } from 'react'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import { deepSeekEndpoint, displayEndpoint } from '../../agent/providers/endpoint.js'
import ProviderProfiles from './ProviderProfiles.js'
import { loadFullConfig } from '../../utils/credentials.js'
import { loadMergedSettings, saveUserSettings } from '../../settings/index.js'
import { WelcomeScreen } from '../layout/WelcomeScreen.js'
import { getThemeColors } from '../theme.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'

export type { ThemeName, ProviderName, ProviderConfig } from '../../types/provider.js'
import type { ThemeName, ProviderName, ProviderConfig } from '../../types/provider.js'
import { readClipboardSync } from '../../utils/platform.js'
import { checkedProviderUrl, listDeepSeekModels } from '../../agent/providers/catalog.js'
import { afterKeyCheck, checkOfficialDeepSeekApi, checkProviderModelCatalogConnectivity } from './deepseekHealth.js'
import { createProviderProfile, loadProviderProfiles, migrateLegacyProviderProfile, updateProviderProfiles, type ProviderProfile } from '../../utils/providerProfiles.js'

type SetupRoute = ProviderName | 'gateway'

export const PROVIDERS: { label: string; value: SetupRoute; hint: string }[] = [
  { value: 'deepseek', label: 'DeepSeek API',          hint: 'platform.deepseek.com/api_keys' },
  { value: 'gateway',  label: 'Custom API / gateway',   hint: 'OpenAI-compatible endpoint with an API key' },
  { value: 'bedrock',  label: 'Amazon Bedrock',         hint: 'AWS profile from ~/.aws/credentials' },
  { value: 'vertex',   label: 'Google Vertex AI',       hint: 'GCP project + service account JSON' },
  { value: 'local',    label: 'Local model (no API key)', hint: 'Ollama or LM Studio without authentication' },
]

const THEMES: { label: string; value: ThemeName }[] = [
  { label: 'Dark mode', value: 'dark' },
  { label: 'Light mode', value: 'light' },
  { label: 'Dark mode (colorblind-friendly)', value: 'dark-daltonized' },
  { label: 'Light mode (colorblind-friendly)', value: 'light-daltonized' },
  { label: 'Dark mode (ANSI colors only)', value: 'dark-ansi' },
  { label: 'Light mode (ANSI colors only)', value: 'light-ansi' },
]

interface SavedConfig {
  providerConfig: ProviderConfig | null
  theme: ThemeName
  language: string | null
  enchant: boolean
  configurationError?: string
  needsRepair?: boolean
}

/** A missing selection may be repaired in the profile picker. Never guess another account. */
export async function loadSavedConfig(): Promise<SavedConfig> {
  try {
    const [cfg, settings] = await Promise.all([loadFullConfig(), loadMergedSettings()])
    let profiles = await loadProviderProfiles()
    if (profiles.length === 0 && (!settings.provider?.activeProfileId || settings.provider.activeProfileId === 'legacy-default')) {
      // Only migrate values that were already stored on disk. Shell credentials are temporary.
      const legacy = migrateLegacyProviderProfile(settings, cfg, {})
      if (legacy) {
        profiles = await updateProviderProfiles(existing => existing.length === 0 ? [legacy] : existing)
      }
    }
    let profile = profiles.find(entry => entry.id === settings.provider?.activeProfileId)
    if (!profile && profiles.length && !settings.provider?.activeProfileId) {
      profile = profiles[0]
      if (profile) await saveUserSettings({ provider: { activeProfileId: profile.id } })
    }
    const providerConfig: ProviderConfig | null = profile
      ? { ...profile, profileId: profile.id }
      : !profiles.length && !settings.provider?.activeProfileId ? migrateLegacyProviderProfile(settings, cfg) : null
    const provider = providerConfig?.provider ?? 'deepseek'
    const isReady =
      (provider === 'deepseek' && !!providerConfig?.apiKey?.trim()) ||
      (provider === 'bedrock' && !!providerConfig?.awsRegion) ||
      (provider === 'vertex' && !!providerConfig?.gcpProject && !!providerConfig.gcpCredentials) ||
      (provider === 'local' && !!providerConfig?.localBaseUrl)
    let configurationError = profiles.length && !profile ? 'The selected provider profile is missing.'
      : profile && !isReady ? 'The selected profile is incomplete.' : undefined
    if (providerConfig?.provider === 'deepseek' && isReady) {
      try { deepSeekEndpoint(providerConfig) }
      catch { configurationError = 'Invalid provider URL. Use HTTPS or a loopback address without embedded credentials.' }
    }
    return {
      providerConfig: isReady && !configurationError ? providerConfig : null,
      configurationError,
      theme: (settings.interface?.theme ?? cfg.THEME ?? 'dark') as ThemeName,
      language: settings.interface?.language ?? cfg.LANGUAGE ?? null,
      enchant: settings.promptRefiner?.enabled ?? cfg.ENCHANT !== 'false',
    }
  } catch {
    return { providerConfig: null, theme: 'dark', language: null, enchant: false, needsRepair: true,
      configurationError: 'Check the JSON and permissions of ~/.deepseek/provider-profiles.json, config.json and settings.json.' }
  }
}

const PROVIDER_FIELDS: Record<SetupRoute, { key: string; label: string; hint: string; secret?: boolean }[]> = {
  deepseek: [
    { key: 'DEEPSEEK_API_KEY',  label: 'DeepSeek API Key',  hint: 'platform.deepseek.com/api_keys', secret: true },
  ],
  gateway: [
    { key: 'DEEPSEEK_BASE_URL', label: 'Base URL', hint: 'e.g. https://gateway.example.com/v1 or localhost:8080' },
    { key: 'DEEPSEEK_API_KEY', label: 'Gateway API key', hint: '', secret: true },
    { key: 'MODEL', label: 'Model ID', hint: 'No catalog endpoint. Type the model ID to save without verification.' },
  ],
  bedrock: [
    { key: 'AWS_REGION',  label: 'AWS Region',       hint: 'e.g. us-east-1' },
    { key: 'AWS_PROFILE', label: 'AWS Profile Name',  hint: 'from ~/.aws/credentials (default: default)' },
  ],
  vertex: [
    { key: 'GCP_PROJECT',     label: 'GCP Project ID', hint: 'your-project-id' },
    { key: 'GCP_LOCATION',    label: 'GCP Location',   hint: 'e.g. us-central1' },
    { key: 'GCP_CREDENTIALS', label: 'Service Account JSON path', hint: '/path/to/sa.json' },
  ],
  local: [
    { key: 'LOCAL_BASE_URL', label: 'Base URL', hint: 'e.g. http://localhost:11434/v1' },
    { key: 'LOCAL_MODEL',    label: 'Model name', hint: 'e.g. deepseek-r1:8b, llama3, mistral' },
  ],
}

type Step = 'recovery' | 'profiles' | 'theme' | 'provider' | 'fields' | 'done'

interface Props {
  configurationError?: string
  needsRepair?: boolean
  onRetry?(): void
  onDone(theme: ThemeName, providerConfig: ProviderConfig): void
  /** Injectable model-catalog connectivity check for local setup tests. */
  probeProvider?: (config: ProviderConfig, options: { signal: AbortSignal }) => Promise<string[]>
}

/** First-run wizard: picks a theme, then a provider, then prompts for that provider's fields, saving credentials and a provider profile before calling onDone. */
export function ApiKeySetup({ onDone, configurationError, needsRepair, onRetry, probeProvider = checkProviderModelCatalogConnectivity }: Props) {
  const size = useContext(TerminalSizeContext)
  const rows = size?.rows ?? process.stdout.rows ?? 24
  const compact = (size?.columns ?? process.stdout.columns ?? 80) < 72 || rows < 24
  const [step, setStep] = useState<Step>(configurationError ? 'recovery' : 'theme')
  const [themeIdx, setThemeIdx] = useState(0)
  const [providerIdx, setProviderIdx] = useState(0)
  const [fieldIdx, setFieldIdx] = useState(0)
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [currentInput, setCurrentInput] = useState('')
  const [error, setError] = useState('')
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [saving, setSaving] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const probe = useRef<AbortController | null>(null)
  useEffect(() => () => probe.current?.abort(), [])
  const [donePayload, setDonePayload] = useState<{ theme: ThemeName; config: ProviderConfig } | null>(null)

  const selectedTheme = THEMES[themeIdx]!.value
  const route = PROVIDERS[providerIdx]!.value
  const selectedProvider = route === 'gateway' ? 'deepseek' : route
  const fields = PROVIDER_FIELDS[route]
  const currentField = fields[fieldIdx]!

  const completeSetup = (updated: Record<string, string>) => {
    if (saving) return
    setSaving(true)
    const profile: ProviderProfile = {
      ...createProviderProfile(route === 'gateway' ? new URL(updated.DEEPSEEK_BASE_URL!).host : selectedProvider, selectedProvider),
      apiKey: updated['DEEPSEEK_API_KEY'], baseURL: updated['DEEPSEEK_BASE_URL'],
      awsRegion: updated['AWS_REGION'], awsProfile: updated['AWS_PROFILE'],
      gcpProject: updated['GCP_PROJECT'], gcpLocation: updated['GCP_LOCATION'], gcpCredentials: updated['GCP_CREDENTIALS'],
      localBaseUrl: updated['LOCAL_BASE_URL'], localModel: updated['LOCAL_MODEL'], model: updated['MODEL'] ?? updated['LOCAL_MODEL'],
    }
    // Credentials, including any URL query, belong only in the private profile.
    updateProviderProfiles(existing => [...existing, profile])
      .then(async () => {
        try {
          await saveUserSettings({
            provider: { name: selectedProvider, activeProfileId: profile.id },
            interface: { theme: selectedTheme },
          })
        } catch (error) {
          await updateProviderProfiles(existing => existing.filter(entry => entry.id !== profile.id))
          throw error
        }
      })
      .then(() => {
        setStep('done')
        setDonePayload({ theme: selectedTheme, config: { ...profile, profileId: profile.id } })
      })
      .catch((e: unknown) => setError(`Failed to save: ${(e as Error).message}`))
      .finally(() => setSaving(false))
  }

  useEffect(() => {
    if (donePayload) {
      const t = setTimeout(() => onDone(donePayload.theme, donePayload.config), 50)
      return () => clearTimeout(t)
    }
  }, [donePayload, onDone])

  async function checkKey(updated: Record<string, string>, signal: AbortSignal) {
    const apiKey = updated.DEEPSEEK_API_KEY!
    if (route === 'deepseek') {
      const health = await checkOfficialDeepSeekApi(apiKey, globalThis.fetch, signal)
      if (signal.aborted) return
      const result = afterKeyCheck(health)
      if (result.next === 'complete') completeSetup({ ...updated, DEEPSEEK_BASE_URL: 'https://api.deepseek.com' })
      else {
        if (health === 'auth-error') setCurrentInput('')
        setError(result.message)
      }
      return
    }

    let available: string[] = []
    try {
      available = await listDeepSeekModels({ provider: 'deepseek', baseURL: updated.DEEPSEEK_BASE_URL, apiKey }, globalThis.fetch, 8_000, signal)
    } catch (e) {
      if (signal.aborted) return
      const status = (e as { status?: number })?.status
      if (status === 401 || status === 403) {
        setCurrentInput('')
        setError('Gateway rejected the key. Re-enter it or press Esc to change the URL.')
        return
      }
      // Some chat gateways deliberately do not implement GET /models.
      if (status !== 404 && status !== 405) {
        setError('Cannot load gateway models. Enter to retry · Esc to change the URL')
        return
      }
    }
    if (signal.aborted) return
    setModels(available)
    setFieldValues(updated)
    setFieldIdx(fieldIdx + 1)
    setCurrentInput(available[0] ?? '')
  }

  function startProbe(run: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController()
    probe.current = controller
    setCheckingHealth(true)
    void run(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError('Could not check the provider. Enter to retry · Esc back')
    }).finally(() => {
      if (probe.current === controller) {
        probe.current = null
        setCheckingHealth(false)
      }
    })
  }

  useInput((input: string, key: Key) => {
    if (key.ctrl && input === 'c') process.exit(0)
    if (saving || (key.isPasted && step !== 'fields')) return
    if (step === 'recovery') {
      if (input === 'r') onRetry?.()
      else if (input === 'p' && !needsRepair) setStep('profiles')
      else if (key.return && !needsRepair) setStep('theme')
      else if (key.escape || input === 'q') process.exit(0)
      return
    }

    if (step === 'theme') {
      if (key.upArrow) { setThemeIdx((i) => (i - 1 + THEMES.length) % THEMES.length); return }
      if (key.downArrow) { setThemeIdx((i) => (i + 1) % THEMES.length); return }
      if (key.return) { setStep('provider'); return }
      if (key.escape) process.exit(0)
      return
    }

    if (step === 'provider') {
      if (key.upArrow) { setProviderIdx((i) => (i - 1 + PROVIDERS.length) % PROVIDERS.length); return }
      if (key.downArrow) { setProviderIdx((i) => (i + 1) % PROVIDERS.length); return }
      if (key.return) {
        setFieldIdx(0); setFieldValues({}); setCurrentInput(''); setModels([]); setError(''); setStep('fields')
        return
      }
      if (key.escape) { setStep('theme'); return }
      return
    }

    if (step === 'fields') {
      if (key.escape) {
        probe.current?.abort()
        probe.current = null
        setCheckingHealth(false)
        setError('')
        setModels([])
        setCurrentInput('')
        if (fieldIdx > 0) {
          const previous = fields[fieldIdx - 1]!
          setFieldIdx(fieldIdx - 1)
          if (!previous.secret) setCurrentInput(fieldValues[previous.key] ?? '')
          // Moving back to a different destination must discard any key already entered.
          setFieldValues(Object.fromEntries(fields.slice(0, fieldIdx - 1).map(f => [f.key, fieldValues[f.key]!])))
        } else {
          setFieldValues({})
          setStep('provider')
        }
        return
      }
      if (checkingHealth || probe.current) return
      if (currentField.key === 'MODEL' && models.length && (key.upArrow || key.downArrow)) {
        const index = models.indexOf(currentInput)
        setCurrentInput(models[(index + (key.upArrow ? -1 : 1) + models.length) % models.length]!)
        setError('')
        return
      }
      if (key.ctrl && input === 'u') { setCurrentInput(''); setError(''); return }
      if (key.return) {
        let trimmed = currentInput.trim()
        if (!trimmed) { setError(`${currentField.label} cannot be empty.`); return }
        if (currentField.key === 'DEEPSEEK_BASE_URL') {
          try { trimmed = checkedProviderUrl(trimmed) }
          catch (e) { setError((e as Error).message); return }
        }
        if (currentField.key === 'MODEL' && models.length && !models.includes(trimmed)) {
          setError('Unknown model. Use ↑↓ to pick an available model.')
          return
        }
        const updated = { ...fieldValues, [currentField.key]: trimmed }
        setError('')
        if (currentField.key === 'DEEPSEEK_API_KEY') {
          startProbe(signal => checkKey(updated, signal))
        } else if (fieldIdx < fields.length - 1) {
          setFieldValues(updated)
          setFieldIdx(fieldIdx + 1)
          setCurrentInput('')
        } else if (route === 'gateway') completeSetup(updated)
        else {
          const providerConfig: ProviderConfig = {
            provider: selectedProvider,
            awsRegion: updated['AWS_REGION'],
            awsProfile: updated['AWS_PROFILE'],
            gcpProject: updated['GCP_PROJECT'],
            gcpLocation: updated['GCP_LOCATION'],
            gcpCredentials: updated['GCP_CREDENTIALS'],
            localBaseUrl: updated['LOCAL_BASE_URL'],
            localModel: updated['LOCAL_MODEL'],
          }
          startProbe(async signal => {
            try {
              const models = await probeProvider(providerConfig, { signal })
              if (signal.aborted) return
              if (!models.length) { setError(`No models were returned by the ${selectedProvider} model catalog.`); return }
              if (selectedProvider === 'local' && !models.includes(updated['LOCAL_MODEL']!.trim())) {
                setError('Configured local model was not returned by the local endpoint.')
                return
              }
              completeSetup(updated)
            } catch (e) {
              if (signal.aborted) return
              if (selectedProvider === 'local' && (e as Error).message?.startsWith('Configured local model')) {
                setError('Configured local model was not found. Check its name and try again.')
              } else setError(`Cannot load ${selectedProvider} models. Check the configuration · Esc back`)
            }
          })
        }
        return
      }
      if (key.backspace) { setCurrentInput((s) => s.slice(0, -1)); setError(''); return }
      // Ctrl+Shift+V: paste from clipboard
      if (key.ctrl && key.shift && input === 'v') {
        try {
          const text = readClipboardSync().trim()
          if (text) { setCurrentInput((s) => s + text); setError('') }
        } catch { /* clipboard not available */ }
        return
      }
      if (!key.ctrl && !key.meta && input && input.length >= 1) { setCurrentInput((s) => s + input); setError('') }
    }
  })

  const colors = getThemeColors(selectedTheme)

  if (step === 'recovery') {
    return <Box flexDirection="column" paddingX={1}>
      <Text bold>Provider setup needs attention</Text>
      <Text>{configurationError}</Text>
      <Text color={colors.textDim}>{needsRepair ? 'r retry after fixing the file · Esc exit' : 'p saved profiles · Enter new profile · r retry · Esc exit'}</Text>
    </Box>
  }
  if (step === 'profiles') {
    return <ProviderProfiles theme={selectedTheme} onBack={() => setStep('recovery')}
      onTest={config => config.provider === 'deepseek' ? listDeepSeekModels(config) : checkProviderModelCatalogConnectivity(config)}
      onActivate={async profile => {
        onDone(selectedTheme, { ...profile, profileId: profile.id })
        return 'active'
      }} />
  }
  if (step === 'done') {
    return <Box marginTop={1}><Text color={colors.success}>{'✓ Saved! Starting DeepSeek Code…'}</Text></Box>
  }

  if (compact && (step === 'theme' || step === 'provider')) {
    const themes = step === 'theme'
    const choices = themes ? THEMES : PROVIDERS
    const selected = themes ? themeIdx : providerIdx
    const limit = Math.max(1, rows - 4)
    const start = Math.max(0, Math.min(selected - Math.floor(limit / 2), choices.length - limit))
    return <Box flexDirection="column" paddingX={1}>
      <Text bold>{themes ? 'Choose theme' : 'Choose provider'} · {selected + 1}/{choices.length}</Text>
      {choices.slice(start, start + limit).map((choice, offset) => {
        const focused = selected === start + offset
        return <Text key={choice.value} bold={focused} color={focused ? colors.primary : colors.text} wrap="truncate-end">
          {focused ? '› ' : '  '}{choice.label}
        </Text>
      })}
      <Text color={colors.textDim}>↑↓ move · Enter · Esc {themes ? 'exit' : 'back'}</Text>
    </Box>
  }
  let content: React.ReactNode = null

  if (step === 'theme') {
    content = (
      <Box flexDirection="column" marginTop={1}>
        <Text>Choose a theme</Text>
        <Box flexDirection="row" marginTop={1} gap={2}>
          {/* Theme list (left) */}
          <Box flexDirection="column">
            {THEMES.map((t, i) => (
              <Box key={t.value}>
                <Text color={i === themeIdx ? colors.primary : undefined}>{i === themeIdx ? '❯ ' : '  '}{t.label}</Text>
              </Box>
            ))}
          </Box>

          {/* Separator */}
          <Box flexDirection="column">
            {Array.from({ length: THEMES.length }).map((_, i) => (
              <Text key={i} color={colors.rule}>{'│'}</Text>
            ))}
          </Box>

          {/* Diff preview (right) */}
          <Box flexDirection="column">
            <Text color={colors.textSubtle} italic>{'Preview — demo.js'}</Text>
            <Text color={colors.textDim}>{' function greet(name) {'}</Text>
            <Text backgroundColor={colors.diffRemoved} color={colors.diffRemovedWord}>{'-  return "Hello";'}</Text>
            <Text backgroundColor={colors.diffAdded} color={colors.diffAddedWord}>{'+  return "Hi " + name;'}</Text>
            <Text color={colors.textDim}>{' }'}</Text>
          </Box>
        </Box>
        <Text color={colors.textDim}>{'↑↓ navigate · Enter select · Esc exit'}</Text>
      </Box>
    )
  } else if (step === 'provider') {
    content = (
      <Box flexDirection="column" marginTop={1}>
        <Text>Choose your AI provider</Text>
        <Box flexDirection="column" marginTop={1}>
          {PROVIDERS.map((p, i) => (
            <Text key={p.value} color={i === providerIdx ? colors.primary : undefined}>{i === providerIdx ? '❯ ' : '  '}{p.label}</Text>
          ))}
        </Box>
        <Text color={colors.textDim}>{PROVIDERS[providerIdx]!.hint}</Text>
        <Text color={colors.textDim}>{'↑↓ navigate · Enter select · Esc back'}</Text>
      </Box>
    )
  } else if (step === 'fields') {
    const progress = `(${fieldIdx + 1}/${fields.length})`
    content = (
      <Box flexDirection="column" marginTop={1}>
        <Text>{PROVIDERS[providerIdx]!.label + ' setup ' + progress}</Text>
        <Text bold>{currentField.label}</Text>
        <Text color={colors.textDim} wrap="truncate-end">{route === 'gateway' && currentField.secret
          ? `Send only to ${new URL(fieldValues.DEEPSEEK_BASE_URL!).origin}`
          : currentField.key === 'MODEL' && models.length
            ? `↑↓ pick a model · Ctrl+U to type an ID`
            : currentField.hint}</Text>
        <Box marginTop={1}>
          <Text color={colors.primary}>{'> '}</Text>
          <Text wrap="truncate-start">{currentField.secret ? '•'.repeat(Math.min(24, currentInput.length)) : currentField.key.endsWith('BASE_URL') ? displayEndpoint(currentInput) : currentInput}</Text>
          <Text color={colors.primary}>{'█'}</Text>
        </Box>
        {saving ? <Text color={colors.textDim}>Saving…</Text> : checkingHealth ? <Text color={colors.textDim}>Checking model catalog connectivity… · Esc back</Text> : error ? <Text color={colors.error}>{error}</Text> : <Text color={colors.textDim}>{fieldIdx === fields.length - 1 ? 'Enter to save · Esc back' : 'Enter to continue · Esc back'}</Text>}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
      {compact ? content : <WelcomeScreen theme={selectedTheme}>{content}</WelcomeScreen>}
    </Box>
  )
}
