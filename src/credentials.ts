export interface CredentialLike {
  active?: boolean
  integrationID?: string
  value?: {
    type?: string
    key?: string
  }
}

/** Pick the active OpenRouter API key without persisting or exposing it to the interface. */
export function activeOpenRouterKey(credentials: readonly CredentialLike[]): string | undefined {
  const credential = credentials.find((item) =>
    item.active && item.integrationID?.toLowerCase() === "openrouter" && item.value?.type === "key" && item.value.key,
  )
  return credential?.value?.key
}

interface CredentialClient {
  credential: {
    list(): Promise<readonly CredentialLike[]>
  }
}

/** Read the active key without persisting or exposing it to the interface. */
export async function openRouterKey(
  client: CredentialClient,
  environment?: { OPENROUTER_API_KEY?: string },
): Promise<string | undefined> {
  const credentials = await client.credential.list().catch(() => [])
  return activeOpenRouterKey(credentials) ?? environment?.OPENROUTER_API_KEY
}