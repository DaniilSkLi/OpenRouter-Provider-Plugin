import { modelWithRoutingVariant } from "./model.ts"
import { requestServiceTier } from "./openrouter.ts"
import type { ProviderSelection, RoutingSettings } from "./types.ts"

type Options = Record<string, any>

function isAncestorOrSelf(candidate: string, tag: string): boolean {
  return candidate === tag || tag.startsWith(`${candidate}/`)
}

function isStrictDescendant(candidate: string, tag: string): boolean {
  return candidate.startsWith(`${tag}/`)
}

/** Apply OpenRouter's hard routing constraint without discarding unrelated preferences. */
export function applySelection(options: Options, selection: ProviderSelection): void {
  const current = options.provider && typeof options.provider === "object" && !Array.isArray(options.provider)
    ? options.provider
    : {}
  const match = selection.match ?? "prefix"
  const ignore = Array.isArray(current.ignore)
    ? current.ignore.filter((item: unknown) => typeof item !== "string" || !isAncestorOrSelf(item, selection.provider))
    : current.ignore

  let nextIgnore = ignore
  if (match === "exact") {
    const descendants = (selection.ignoreTags ?? []).filter((tag) => isStrictDescendant(tag, selection.provider))
    if (descendants.length) {
      const existing: unknown[] = Array.isArray(nextIgnore) ? nextIgnore : []
      nextIgnore = [...new Set([...existing, ...descendants])]
    }
    // The slug names the endpoint's tier, but an inherited or workspace tier can still conflict.
    options.service_tier = selection.serviceTier ?? requestServiceTier(selection.provider)
    delete options.speed
  }

  options.provider = {
    ...current,
    order: [selection.provider],
    only: [selection.provider],
    allow_fallbacks: false,
    ...(nextIgnore ? { ignore: nextIgnore } : {}),
  }
}

/** Apply settings used only while Automatic routing is active. */
export function applyAutomaticRouting(options: Options, settings: RoutingSettings): boolean {
  let changed = false
  if (settings.serviceTier) {
    options.service_tier = settings.serviceTier
    delete options.speed
    changed = true
  }
  if (settings.variant && typeof options.model === "string" && options.model.trim()) {
    options.model = modelWithRoutingVariant(options.model, settings.variant)
    changed = true
  }
  return changed
}
