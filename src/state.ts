import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { homedir } from "node:os"
import type {
  MatchMode,
  ProviderSelection,
  RoutingSettings,
  RoutingVariant,
  ServiceTier,
  SessionModel,
  SharedState,
} from "./types.ts"
import { isOpenRouterModel, normalizeModelID } from "./model.ts"

export const emptyState = (): SharedState => ({ version: 1, selections: {}, sessions: {}, routing: {}, matches: {} })

export function statePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.OPENCODE_OPENROUTER_STATE_PATH) return env.OPENCODE_OPENROUTER_STATE_PATH
  const configDir = env.OPENCODE_CONFIG_DIR || join(homedir(), ".config", "opencode")
  return join(configDir, "openrouter-provider.json")
}

export function readState(path = statePath()): SharedState {
  if (!existsSync(path)) return emptyState()
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<SharedState>
    return {
      version: 1,
      selections: parsed.selections && typeof parsed.selections === "object" ? parsed.selections : {},
      sessions: parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {},
      routing: parsed.routing && typeof parsed.routing === "object" ? parsed.routing : {},
      matches: parsed.matches && typeof parsed.matches === "object" ? parsed.matches : {},
    }
  } catch {
    return emptyState()
  }
}

export function writeState(state: SharedState, path = statePath()): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 })
  renameSync(temporary, path)
  try { chmodSync(path, 0o600) } catch { /* Windows may not support POSIX modes. */ }
}

export function getSelection(modelID: string, path = statePath()): ProviderSelection | undefined {
  return readState(path).selections[normalizeModelID(modelID)]
}

export interface SelectionDetails {
  match?: MatchMode
  serviceTier?: ServiceTier
  ignoreTags?: string[]
}

export function selectProvider(
  modelID: string,
  provider: string,
  providerName: string,
  details: SelectionDetails = {},
  path = statePath(),
): ProviderSelection {
  const id = normalizeModelID(modelID)
  const state = readState(path)
  const match = details.match ?? "prefix"
  const selection: ProviderSelection = {
    modelID: id,
    provider,
    providerName,
    selectedAt: Date.now(),
    match,
  }
  if (match === "exact") {
    if (details.serviceTier) selection.serviceTier = details.serviceTier
    const ignoreTags = details.ignoreTags
      ? [...new Set(details.ignoreTags.filter((tag) => tag.startsWith(`${provider}/`)))]
      : []
    if (ignoreTags.length) selection.ignoreTags = ignoreTags
  }
  state.selections[id] = selection
  writeState(state, path)
  return selection
}

export function clearProvider(modelID: string, path = statePath()): void {
  const state = readState(path)
  delete state.selections[normalizeModelID(modelID)]
  writeState(state, path)
}

export function getRoutingSettings(modelID: string, path = statePath()): RoutingSettings {
  return readState(path).routing[normalizeModelID(modelID)] ?? {}
}

export function getMatchMode(modelID: string, path = statePath()): MatchMode {
  return readState(path).matches[normalizeModelID(modelID)] ?? "exact"
}

export function setMatchMode(modelID: string, match: MatchMode, path = statePath()): MatchMode {
  const id = normalizeModelID(modelID)
  const state = readState(path)
  if (match === "exact") delete state.matches[id]
  else state.matches[id] = match
  writeState(state, path)
  return match
}

export interface RoutingSettingsUpdate {
  serviceTier?: ServiceTier | null
  variant?: RoutingVariant | null
}

export function setRoutingSettings(
  modelID: string,
  update: RoutingSettingsUpdate,
  path = statePath(),
): RoutingSettings {
  const id = normalizeModelID(modelID)
  const state = readState(path)
  const next: RoutingSettings = { ...state.routing[id] }
  if ("serviceTier" in update) {
    if (update.serviceTier) next.serviceTier = update.serviceTier
    else delete next.serviceTier
  }
  if ("variant" in update) {
    if (update.variant) next.variant = update.variant
    else delete next.variant
  }
  if (next.serviceTier || next.variant) state.routing[id] = next
  else delete state.routing[id]
  writeState(state, path)
  return next
}

export function rememberSessionModel(
  sessionID: string,
  providerID: string,
  modelID: string,
  path = statePath(),
): void {
  const state = readState(path)
  const normalized = normalizeModelID(modelID)
  const previous = state.sessions[sessionID]
  if (previous?.providerID === providerID && previous?.modelID === normalized) return
  const value: SessionModel = { providerID, modelID: normalized, updatedAt: Date.now() }
  state.sessions[sessionID] = value
  const sessions = Object.entries(state.sessions)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, 100)
  state.sessions = Object.fromEntries(sessions)
  writeState(state, path)
}

/**
 * The most recently remembered OpenRouter model across all sessions. New sessions have no
 * durable model until the first message, so host "current model" APIs can return undefined;
 * both OpenCode frontends default a new session to the most recent model, making this the
 * closest available answer.
 */
export function mostRecentOpenRouterModel(path = statePath()): string | undefined {
  let best: SessionModel | undefined
  for (const session of Object.values(readState(path).sessions)) {
    if (!isOpenRouterModel(session.providerID, session.modelID)) continue
    if (!best || session.updatedAt > best.updatedAt) best = session
  }
  return best?.modelID
}
