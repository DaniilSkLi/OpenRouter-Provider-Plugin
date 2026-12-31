import assert from "node:assert/strict"
import test from "node:test"
import { fetchProviders, groupProviders, providerSlug, requestServiceTier } from "../src/openrouter.ts"
import type { OpenRouterEndpoint } from "../src/types.ts"

const endpoint = (values: Partial<OpenRouterEndpoint>): OpenRouterEndpoint => ({
  name: "Provider | model",
  provider_name: "Provider",
  tag: "provider",
  status: 0,
  pricing: { prompt: "0.000001", completion: "0.000002" },
  ...values,
})

test("extracts routable provider slugs", () => {
  assert.equal(providerSlug("azure/swedencentral"), "azure")
  assert.equal(providerSlug("anthropic"), "anthropic")
})

test("maps endpoint labels to canonical top-level service tiers", () => {
  assert.equal(requestServiceTier("fireworks"), "default")
  assert.equal(requestServiceTier("fireworks/us/spot"), "default")
  assert.equal(requestServiceTier("fireworks/flex", "flex"), "flex")
  assert.equal(requestServiceTier("baseten/fast", "priority"), "priority")
  assert.equal(requestServiceTier("relace/prime", null), "priority")
  assert.equal(requestServiceTier("deepinfra/turbo"), "priority")
  assert.equal(requestServiceTier("fireworks/ultrafast", "ultrafast"), "ultrafast")
})

test("exposes every endpoint tag, including region and service-tier variants", () => {
  const providers = groupProviders([
    endpoint({ tag: "azure/global", provider_name: "Azure", pricing: { prompt: "0.000002", completion: "0.000004" } }),
    endpoint({
      tag: "azure", provider_name: "Azure", latency_last_30m: 800, throughput_last_30m: 42, uptime_last_30m: 99.9,
      pricing: { prompt: "0.000001", completion: "0.000002", input_cache_read: "0.00000000441" },
    }),
    endpoint({ tag: "google-ai-studio/flex", provider_name: "Google AI Studio", service_tier: "flex" }),
    endpoint({ tag: "google-ai-studio/priority", provider_name: "Google AI Studio", service_tier: "priority" }),
  ])
  assert.equal(providers.length, 4)

  const azure = providers.find((item) => item.slug === "azure")!
  assert.equal(azure.endpointTag, "azure")
  assert.equal(azure.providerSlug, "azure")
  assert.equal(azure.variantLabel, undefined)
  assert.equal(azure.variantCount, 1)
  assert.equal(azure.cacheReadPrice, "0.00000000441")
  assert.equal(azure.latency, 800)
  assert.equal(azure.throughput, 42)
  assert.equal(azure.uptime30m, 99.9)

  const global = providers.find((item) => item.slug === "azure/global")!
  assert.equal(global.endpointTag, "azure/global")
  assert.equal(global.providerSlug, "azure")
  assert.equal(global.variantLabel, "global")

  const flex = providers.find((item) => item.slug === "google-ai-studio/flex")!
  assert.equal(flex.variantLabel, "Flex")
  assert.equal(flex.serviceTier, "flex")

  const priority = providers.find((item) => item.slug === "google-ai-studio/priority")!
  assert.equal(priority.variantLabel, "Priority")
  assert.equal(priority.serviceTier, "priority")
})

test("labels nested variant, region, and tier segments", () => {
  const [provider] = groupProviders([endpoint({ tag: "baseten/fp4/us/priority", service_tier: "priority" })])
  assert.equal(provider.slug, "baseten/fp4/us/priority")
  assert.equal(provider.providerSlug, "baseten")
  assert.equal(provider.variantLabel, "fp4 · us · Priority")
})

test("groups duplicate tags but keeps distinct tiers separate", () => {
  const providers = groupProviders([
    endpoint({ tag: "openai/flex", service_tier: "flex", pricing: { prompt: "0.0000001", completion: "0.0000002" } }),
    endpoint({ tag: "openai", pricing: { prompt: "0.0000002", completion: "0.0000004" } }),
    endpoint({ tag: "openai", pricing: { prompt: "0.0000003", completion: "0.0000006" } }),
  ])
  assert.equal(providers.length, 2)
  assert.equal(providers.find((item) => item.slug === "openai")?.variantCount, 2)
  assert.equal(providers.find((item) => item.slug === "openai/flex")?.variantLabel, "Flex")
})

test("normalizes unavailable null prices for the RPC contract", () => {
  const [provider] = groupProviders([endpoint({
    pricing: { prompt: null, completion: null, input_cache_read: null },
  })])
  assert.equal("promptPrice" in provider, false)
  assert.equal("completionPrice" in provider, false)
  assert.equal("cacheReadPrice" in provider, false)
})

test("uses p50 latency and throughput from percentile metrics", () => {
  const [provider] = groupProviders([endpoint({
    latency_last_30m: { p50: 289, p90: 917.4 },
    throughput_last_30m: { p50: 370, p90: 157 },
  })])
  assert.equal(provider.latency, 289)
  assert.equal(provider.throughput, 370)
})

test("fetches with the existing key without persisting it", async () => {
  let seenUrl = ""
  let seenAuth = ""
  const fetchImpl = async (input: any, init?: any) => {
    seenUrl = String(input)
    seenAuth = init?.headers?.Authorization
    return new Response(JSON.stringify({ data: { endpoints: [endpoint({})] } }), { status: 200 })
  }
  const providers = await fetchProviders("openai/gpt-5", { apiKey: "secret-test-key", fetchImpl: fetchImpl as typeof fetch })
  assert.equal(providers.length, 1)
  assert.ok(seenUrl.endsWith("/models/openai/gpt-5/endpoints"))
  assert.equal(seenAuth, "Bearer secret-test-key")
})

test("rejects unsuccessful endpoint responses", async () => {
  const fetchImpl = async () => new Response("no", { status: 503 })
  await assert.rejects(() => fetchProviders("openai/gpt-5", { fetchImpl: fetchImpl as typeof fetch }), /HTTP 503/)
})
