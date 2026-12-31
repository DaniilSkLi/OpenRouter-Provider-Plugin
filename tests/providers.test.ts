import assert from "node:assert/strict"
import test from "node:test"
import {
  defaultProviderSort,
  descendantEndpointTags,
  nextProviderSortDirection,
  nextProviderSortField,
  priceExtreme,
  priceExtremes,
  providerLabel,
  providerSortDirectionLabel,
  providerSortFieldLabel,
  sortProviders,
} from "../src/providers.ts"
import type { ProviderSort, SortField } from "../src/providers.ts"
import type { ProviderInfo } from "../src/types.ts"

const provider = (name: string, values: Partial<ProviderInfo> = {}): ProviderInfo => ({
  slug: name.toLowerCase(),
  name,
  endpointTag: name.toLowerCase(),
  variantCount: 1,
  ...values,
})

const providers = [
  provider("A", { promptPrice: "1", completionPrice: "9", latency: 300, throughput: 10 }),
  provider("B", { promptPrice: "2", completionPrice: "3", cacheReadPrice: "0.2", latency: 100, throughput: 30 }),
  provider("C", { promptPrice: "3", completionPrice: "6", cacheReadPrice: "0.1", latency: 200, throughput: 20 }),
]

const names = (field: SortField, direction: ProviderSort["direction"] = "asc") =>
  sortProviders(providers, { field, direction }).map((item) => item.name)

test("labels an endpoint with its region, variant, or service tier", () => {
  assert.equal(providerLabel({ name: "Google", variantLabel: "global · Priority" }), "Google · global · Priority")
  assert.equal(providerLabel({ name: "Google" }), "Google")
})

test("returns strict descendant endpoint tags", () => {
  const items = [
    provider("Fireworks", { slug: "fireworks" }),
    provider("Fireworks US", { slug: "fireworks/us" }),
    provider("Fireworks Spot", { slug: "fireworks/spot" }),
    provider("Fireworks US Spot", { slug: "fireworks/us/spot" }),
  ]
  assert.deepEqual(descendantEndpointTags(items, "fireworks/us"), ["fireworks/us/spot"])
  assert.deepEqual(descendantEndpointTags(items, "fireworks/x"), [])
})

test("sorts by every price and performance option in both directions", () => {
  const original = providers.map((item) => item.name)
  assert.deepEqual(names("name"), ["A", "B", "C"])
  assert.deepEqual(names("name", "desc"), ["C", "B", "A"])
  assert.deepEqual(names("input"), ["A", "B", "C"])
  assert.deepEqual(names("input", "desc"), ["C", "B", "A"])
  assert.deepEqual(names("output"), ["B", "C", "A"])
  assert.deepEqual(names("output", "desc"), ["A", "C", "B"])
  assert.deepEqual(names("cache"), ["C", "B", "A"])
  assert.deepEqual(names("cache", "desc"), ["B", "C", "A"])
  assert.deepEqual(names("latency"), ["B", "C", "A"])
  assert.deepEqual(names("latency", "desc"), ["A", "C", "B"])
  assert.deepEqual(names("throughput", "desc"), ["B", "C", "A"])
  assert.deepEqual(names("throughput"), ["A", "C", "B"])
  assert.deepEqual(providers.map((item) => item.name), original)
})

test("keeps missing values last in both sort directions", () => {
  const items = [provider("Missing"), ...providers]
  for (const field of ["input", "latency", "throughput"] as const) {
    assert.equal(sortProviders(items, { field, direction: "asc" }).at(-1)?.name, "Missing")
    assert.equal(sortProviders(items, { field, direction: "desc" }).at(-1)?.name, "Missing")
  }
})

test("marks cheapest and most expensive prices independently", () => {
  const extremes = priceExtremes(providers)
  assert.equal(priceExtreme(providers[0], "promptPrice", extremes), "cheapest")
  assert.equal(priceExtreme(providers[2], "promptPrice", extremes), "most-expensive")
  assert.equal(priceExtreme(providers[1], "promptPrice", extremes), undefined)
  assert.equal(priceExtreme(providers[1], "completionPrice", extremes), "cheapest")
  assert.equal(priceExtreme(providers[0], "completionPrice", extremes), "most-expensive")
  assert.equal(priceExtreme(providers[2], "cacheReadPrice", extremes), "cheapest")
  assert.equal(priceExtreme(providers[1], "cacheReadPrice", extremes), "most-expensive")
  assert.equal(priceExtreme(providers[0], "cacheReadPrice", extremes), undefined)
})

test("does not highlight equal or unavailable prices", () => {
  const items = [provider("A", { promptPrice: "1" }), provider("B", { promptPrice: "1" })]
  const extremes = priceExtremes(items)
  assert.equal(priceExtreme(items[0], "promptPrice", extremes), undefined)
  assert.equal(priceExtreme(items[1], "promptPrice", extremes), undefined)
  assert.equal(priceExtreme(items[0], "cacheReadPrice", extremes), undefined)
})

test("cycles sort fields and directions independently", () => {
  assert.equal(defaultProviderSort.field, "name")
  assert.equal(defaultProviderSort.direction, "asc")
  assert.equal(nextProviderSortField("name"), "input")
  assert.equal(nextProviderSortField("throughput"), "name")
  assert.equal(nextProviderSortDirection(defaultProviderSort).direction, "desc")
  assert.equal(providerSortFieldLabel("cache"), "Cache read")
  assert.equal(providerSortDirectionLabel({ field: "input", direction: "desc" }), "Highest first")
  assert.equal(providerSortDirectionLabel({ field: "input", direction: "asc" }), "Lowest first")
  assert.equal(providerSortDirectionLabel({ field: "throughput", direction: "desc" }), "Highest first")
  assert.equal(providerSortDirectionLabel({ field: "name", direction: "asc" }), "A–Z")
})
