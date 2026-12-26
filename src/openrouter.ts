import { endpointUrl } from "./model.ts"
import type { OpenRouterEndpoint, ProviderInfo, ServiceTier } from "./types.ts"

export function providerSlug(tag: string): string {
  return tag.split("/", 1)[0]
}

const tierLabels: Record<string, string> = {
  flex: "Flex",
  priority: "Priority",
  fast: "Priority",
  ultrafast: "Ultrafast",
  turbo: "Turbo",
  highspeed: "Highspeed",
  prime: "Prime",
}

const requestTiers: Record<string, ServiceTier> = {
  flex: "flex",
  priority: "priority",
  fast: "priority",
  turbo: "priority",
  highspeed: "priority",
  prime: "priority",
  ultrafast: "ultrafast",
  default: "default",
}

/** Canonical top-level service_tier request value for an endpoint. */
export function requestServiceTier(tag: string, serviceTier?: string | null): ServiceTier {
  const canonical = (serviceTier ?? "").trim().toLowerCase()
  if (canonical === "default" || canonical === "flex" || canonical === "priority" || canonical === "ultrafast") {
    return canonical
  }
  const last = tag.split("/").filter(Boolean).at(-1)?.toLowerCase() ?? ""
  return requestTiers[last] ?? "default"
}

/**
 * Human-readable suffix for an endpoint tag's variant, region, and tier segments.
 * The API uses `provider[/variant][/region][/tier]`, e.g. `google-vertex/global/flex`.
 */
export function providerVariantLabel(tag: string): string | undefined {
  const segments = tag.split("/").slice(1).filter(Boolean)
  if (segments.length === 0) return undefined
  return segments.map((segment) => tierLabels[segment.toLowerCase()] ?? segment).join(" · ")
}

function representative(endpoints: OpenRouterEndpoint[]): OpenRouterEndpoint {
  return [...endpoints].sort((a, b) => {
    const score = (endpoint: OpenRouterEndpoint) => endpoint.status !== undefined && endpoint.status !== 0 ? 1 : 0
    return score(a) - score(b)
  })[0]
}

function firstMetric<K extends keyof OpenRouterEndpoint>(
  endpoints: OpenRouterEndpoint[],
  key: K,
): OpenRouterEndpoint[K] | undefined {
  return endpoints.find((endpoint) => endpoint[key] != null)?.[key]
}

/**
 * Expose every routable endpoint tag as its own entry. OpenRouter lists region and
 * service-tier endpoints separately, and only the full tag (for example
 * `google-vertex/global/flex`) opts into a non-default tier when used in `provider.only`.
 */
export function groupProviders(endpoints: OpenRouterEndpoint[]): ProviderInfo[] {
  const groups = new Map<string, OpenRouterEndpoint[]>()
  for (const endpoint of endpoints) {
    if (!endpoint || typeof endpoint.tag !== "string" || !endpoint.tag) continue
    const group = groups.get(endpoint.tag) ?? []
    group.push(endpoint)
    groups.set(endpoint.tag, group)
  }

  return [...groups.entries()].map(([tag, group]) => {
    const endpoint = representative(group)
    const scalar = (value: unknown): number | undefined => {
      if (typeof value === "number" && Number.isFinite(value)) return value
      if (typeof value === "object" && value !== null && "p50" in value) {
        const p50 = value.p50
        if (typeof p50 === "number" && Number.isFinite(p50)) return p50
      }
      return undefined
    }
    const provider: ProviderInfo = {
      slug: tag,
      name: endpoint.provider_name || endpoint.name.split("|", 1)[0].trim() || providerSlug(tag),
      endpointTag: tag,
      providerSlug: providerSlug(tag),
      variantLabel: providerVariantLabel(tag),
      serviceTier: endpoint.service_tier ?? undefined,
      variantCount: group.length,
      status: endpoint.status,
      quantization: endpoint.quantization,
      promptPrice: endpoint.pricing?.prompt ?? undefined,
      completionPrice: endpoint.pricing?.completion ?? undefined,
      cacheReadPrice: endpoint.pricing?.input_cache_read ?? undefined,
      uptime30m: endpoint.uptime_last_30m ?? firstMetric(group, "uptime_last_30m"),
      uptime1d: endpoint.uptime_last_1d ?? firstMetric(group, "uptime_last_1d"),
      latency: scalar(endpoint.latency_last_30m ?? firstMetric(group, "latency_last_30m")),
      throughput: scalar(endpoint.throughput_last_30m ?? firstMetric(group, "throughput_last_30m")),
    }
    // JSON-schema RPC validation treats present undefined properties as invalid.
    return Object.fromEntries(Object.entries(provider).filter(([, value]) => value !== undefined)) as ProviderInfo
  }).sort((a, b) => a.name.localeCompare(b.name) || (a.variantLabel ?? "").localeCompare(b.variantLabel ?? ""))
}

export interface FetchProvidersOptions {
  apiKey?: string
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export async function fetchProviders(modelID: string, options: FetchProvidersOptions = {}): Promise<ProviderInfo[]> {
  const request = options.fetchImpl ?? fetch
  const response = await request(endpointUrl(modelID, options.baseUrl), {
    headers: {
      Accept: "application/json",
      ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  })
  if (!response.ok) throw new Error(`OpenRouter endpoints API returned HTTP ${response.status}`)
  const payload = await response.json() as { data?: { endpoints?: OpenRouterEndpoint[] } }
  if (!Array.isArray(payload.data?.endpoints)) throw new Error("OpenRouter returned an invalid endpoints response")
  return groupProviders(payload.data.endpoints)
}
