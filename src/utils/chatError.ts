import { safeDisplayText } from './terminalPreview.js'
import type { ProviderName } from '../types/provider.js'

/**
 * Formats a chat error message based on the provider.
 *
 * Context: /models may work for Bedrock/Vertex (uses native SDK),
 * but the OpenAI-compatible chat endpoint may fail due to missing credentials.
 * This function makes that diagnosis explicit for the user.
 */
export function formatChatError(error: Error, provider: ProviderName): string {
  const raw = safeDisplayText(error.message)

  if (provider === 'bedrock') {
    const isAuthError =
      raw.includes('UnrecognizedClientException') ||
      raw.includes('AccessDeniedException') ||
      raw.includes('InvalidSignatureException') ||
      raw.includes('not authorized') ||
      raw.includes('credentials')

    if (isAuthError) {
      return (
        `AWS credentials error calling chat (${raw}).\n` +
        `Note: /models may work (uses native SDK), but the OpenAI-compatible chat endpoint ` +
        `requires valid AWS credentials in the configured profile (~/.aws/credentials).`
      )
    }

    return (
      `Chat error via Amazon Bedrock: ${raw}\n` +
      `Note: /models may work (uses native SDK), but the OpenAI-compatible chat endpoint ` +
      `may fail due to insufficient credentials or permissions.`
    )
  }

  if (provider === 'vertex') {
    const isMissingCredentials =
      raw.includes('GCP_CREDENTIALS') ||
      raw.includes('service account') ||
      raw.includes('PERMISSION_DENIED') ||
      raw.includes('UNAUTHENTICATED')

    if (isMissingCredentials) {
      return (
        `Google Vertex AI authentication error (${raw}).\n` +
        `Note: /models may work (uses native SDK), but the OpenAI-compatible chat endpoint ` +
        `requires GCP_CREDENTIALS (path to the service account JSON).`
      )
    }

    return (
      `Chat error via Google Vertex AI: ${raw}\n` +
      `Note: /models may work (uses native SDK), but the OpenAI-compatible chat endpoint ` +
      `may fail due to insufficient credentials or permissions.`
    )
  }

  const status = (error as Error & { status?: number }).status
  if (status === 401 || status === 403 || /\b(?:401|403|unauthorized|forbidden)\b/i.test(raw)) {
    const hint = provider === 'local'
      ? 'Local models send no API key. For an authenticated gateway, add a DeepSeek API profile with its Base URL.'
      : 'Check the active profile’s Base URL, API key and model access.'
    return `${raw}\n${hint} Open /config → Provider profiles · t to test.`
  }
  if (/connection (?:refused|error|failed)|timed? out|timeout|ECONNREFUSED|ENOTFOUND|fetch failed/i.test(raw)) {
    return `${raw}\nRun /doctor to check connectivity. Review the Base URL in /config → Provider profiles.`
  }
  return raw
}
