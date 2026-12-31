import assert from "node:assert/strict"
import test from "node:test"
import { applyAutomaticRouting, applySelection } from "../src/routing.ts"

const selection = { modelID: "openai/gpt-5", provider: "azure", providerName: "Azure", selectedAt: 1, match: "prefix" as const }

test("hard-pins a provider and disables fallback", () => {
  const options: Record<string, any> = { temperature: 0.2 }
  applySelection(options, selection)
  assert.equal(options.temperature, 0.2)
  assert.deepEqual(options.provider.order, ["azure"])
  assert.deepEqual(options.provider.only, ["azure"])
  assert.equal(options.provider.allow_fallbacks, false)
  assert.equal("service_tier" in options, false)
})

test("preserves unrelated preferences and removes a conflicting ignore", () => {
  const options: Record<string, any> = {
    provider: { data_collection: "deny", ignore: ["azure", "openai"], allow_fallbacks: true },
  }
  applySelection(options, selection)
  assert.equal(options.provider.data_collection, "deny")
  assert.deepEqual(options.provider.ignore, ["openai"])
  assert.equal(options.provider.allow_fallbacks, false)
})

test("pins a full endpoint tag and removes its conflicting base provider ignore", () => {
  const options: Record<string, any> = { provider: { ignore: ["google-vertex", "openai"] } }
  applySelection(options, {
    ...selection,
    provider: "google-vertex/global/flex",
    providerName: "Google",
  })
  assert.deepEqual(options.provider.order, ["google-vertex/global/flex"])
  assert.deepEqual(options.provider.only, ["google-vertex/global/flex"])
  assert.deepEqual(options.provider.ignore, ["openai"])
  assert.equal(options.provider.allow_fallbacks, false)
})

test("prefix mode preserves inherited service tier and does not add descendant ignores", () => {
  const options: Record<string, any> = {
    service_tier: "flex",
    speed: "fast",
    provider: { ignore: ["fireworks/spot", "openai"] },
  }
  applySelection(options, {
    ...selection,
    provider: "fireworks/spot",
    match: "prefix",
  })
  assert.equal(options.service_tier, "flex")
  assert.equal(options.speed, "fast")
  assert.deepEqual(options.provider.ignore, ["openai"])
})

test("exact mode pins only the selected endpoint and overrides inherited tiers", () => {
  const options: Record<string, any> = {
    service_tier: "flex",
    speed: "fast",
    provider: { ignore: ["fireworks", "fireworks/spot", "openai"] },
  }
  applySelection(options, {
    ...selection,
    provider: "fireworks/spot",
    match: "exact",
    serviceTier: "default",
    ignoreTags: ["fireworks/spot/flex", "fireworks/spot/us", "outside/tag"],
  })
  assert.deepEqual(options.provider.order, ["fireworks/spot"])
  assert.deepEqual(options.provider.only, ["fireworks/spot"])
  assert.deepEqual(options.provider.ignore, ["openai", "fireworks/spot/flex", "fireworks/spot/us"])
  assert.equal(options.service_tier, "default")
  assert.equal("speed" in options, false)
})

test("exact tier endpoints derive a canonical top-level service tier", () => {
  for (const [provider, expected] of [
    ["fireworks/flex", "flex"],
    ["baseten/fast", "priority"],
    ["relace/prime", "priority"],
    ["fireworks/ultrafast", "ultrafast"],
    ["fireworks/us", "default"],
  ] as const) {
    const options: Record<string, any> = {}
    applySelection(options, { ...selection, provider, match: "exact" })
    assert.equal(options.service_tier, expected, provider)
  }
})

test("automatic routing applies selected tier and variant", () => {
  const options: Record<string, any> = {
    model: "google/gemma-3-4b-it:free:floor",
    service_tier: "priority",
    speed: "fast",
    provider: { data_collection: "deny" },
  }
  assert.equal(applyAutomaticRouting(options, { serviceTier: "flex", variant: "nitro" }), true)
  assert.equal(options.model, "google/gemma-3-4b-it:free:nitro")
  assert.equal(options.service_tier, "flex")
  assert.equal("speed" in options, false)
  assert.deepEqual(options.provider, { data_collection: "deny" })
})

test("automatic routing with no selected settings leaves the request untouched", () => {
  const options: Record<string, any> = { model: "openai/gpt-5:exacto", service_tier: "flex" }
  assert.equal(applyAutomaticRouting(options, {}), false)
  assert.equal(options.model, "openai/gpt-5:exacto")
  assert.equal(options.service_tier, "flex")
})
