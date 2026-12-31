import type { Plugin } from "@opencode/plugin/promise/plugin"
import { normalizeModelID } from "./model.ts"
import { fetchProviders } from "./openrouter.ts"
import { OpenRouterRpc } from "./rpc.ts"
import { applyAutomaticRouting, applySelection } from "./routing.ts"
import { clearProvider, getRoutingSettings, getSelection, mostRecentOpenRouterModel, rememberSessionModel, selectProvider } from "./state.ts"
import type { MatchMode, ServiceTier } from "./types.ts"

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string`)
  return value.trim()
}

function replaceJsonBody(request: Request, body: Record<string, unknown>): Request {
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  headers.set("content-type", "application/json")
  return new Request(request, { headers, body: JSON.stringify(body) })
}

const setup: Plugin["setup"] = async (ctx) => {
  await ctx.rpc?.register(OpenRouterRpc, {
    providers: async (value) => {
      const input = value as { modelID?: unknown; apiKey?: unknown; refreshPricing?: unknown }
      const apiKey = input.apiKey === undefined ? undefined : requiredString(input.apiKey, "apiKey")
      const refreshPricing = input.refreshPricing === true
      const modelID = input.modelID === undefined
        // The composer cannot name a model before a new session's first message.
        ? mostRecentOpenRouterModel()
        : normalizeModelID(requiredString(input.modelID, "modelID"))
      if (!modelID) return { modelID: null, providers: [], selected: null }
      return {
        modelID,
        providers: await fetchProviders(modelID, { apiKey, refreshPricing }),
        selected: getSelection(modelID)?.provider ?? null,
      }
    },
    select: async (value) => {
      const input = value as {
        modelID?: unknown
        provider?: unknown
        providerName?: unknown
        match?: unknown
        serviceTier?: unknown
        ignoreTags?: unknown
      }
      const modelID = requiredString(input.modelID, "modelID")
      const provider = requiredString(input.provider, "provider")
      const providerName = requiredString(input.providerName, "providerName")
      const match = input.match === undefined ? undefined : input.match
      if (match !== undefined && match !== "exact" && match !== "prefix") {
        throw new Error("match must be exact or prefix")
      }
      const serviceTier = input.serviceTier === undefined ? undefined : input.serviceTier
      if (
        serviceTier !== undefined &&
        serviceTier !== "default" &&
        serviceTier !== "flex" &&
        serviceTier !== "priority" &&
        serviceTier !== "ultrafast"
      ) {
        throw new Error("serviceTier must be default, flex, priority, or ultrafast")
      }
      const ignoreTags = input.ignoreTags === undefined ? undefined : input.ignoreTags
      if (ignoreTags !== undefined && (!Array.isArray(ignoreTags) || !ignoreTags.every((tag) => typeof tag === "string"))) {
        throw new Error("ignoreTags must be an array of strings")
      }
      selectProvider(modelID, provider, providerName, {
        match: match as MatchMode | undefined,
        serviceTier: serviceTier as ServiceTier | undefined,
        ignoreTags: ignoreTags as string[] | undefined,
      })
      return { selected: provider }
    },
    clear: async (value) => {
      const input = value as { modelID?: unknown }
      clearProvider(requiredString(input.modelID, "modelID"))
      return { selected: null }
    },
  })

  await ctx.session.hook("context", (input) => {
    try {
      rememberSessionModel(input.sessionID, input.model.providerID, String(input.model.id))
    } catch {
      // A read-only config directory must not prevent the model request.
    }
  })

  // Pin the final request after OpenCode has merged model and provider defaults.
  await ctx.session.hook("http.request", async (input) => {
    if (input.model.providerID.toLowerCase() !== "openrouter") return
    const id = normalizeModelID(String(input.model.id))
    const selection = getSelection(id)
    if (selection) {
      const body = await input.request.clone().json() as Record<string, any>
      applySelection(body, selection)
      input.request = replaceJsonBody(input.request, body)
      return
    }

    const settings = getRoutingSettings(id)
    if (!settings.serviceTier && !settings.variant) return
    const body = await input.request.clone().json() as Record<string, any>
    if (!applyAutomaticRouting(body, settings)) return
    input.request = replaceJsonBody(input.request, body)
  })
}

export { setup }
export default { id: "opencode-openrouter-provider", setup } satisfies Plugin
