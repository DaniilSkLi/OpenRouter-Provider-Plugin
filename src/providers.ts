import type { ProviderInfo } from "./types.ts"

export type SortField = "name" | "input" | "output" | "cache" | "effective" | "hit" | "latency" | "throughput"
export type SortDirection = "asc" | "desc"

export interface ProviderSort {
  field: SortField
  direction: SortDirection
}

export const defaultProviderSort: ProviderSort = { field: "name", direction: "asc" }

export type PriceKey = "promptPrice" | "completionPrice" | "cacheReadPrice" | "effectivePrice" | "cacheHitRate"
export type PriceExtreme = "cheapest" | "most-expensive" | undefined

/** Display name including the endpoint's region, variant, or service tier. */
export function providerLabel(provider: Pick<ProviderInfo, "name" | "variantLabel">): string {
  return provider.variantLabel ? `${provider.name} · ${provider.variantLabel}` : provider.name
}

/** Endpoint tags under a selected slug prefix. */
export function descendantEndpointTags(providers: ProviderInfo[], tag: string): string[] {
  const prefix = `${tag}/`
  return [...new Set(providers.map((provider) => provider.slug).filter((slug) => slug.startsWith(prefix)))]
}

export const providerSortFields: ReadonlyArray<SortField> = [
  "name",
  "input",
  "output",
  "cache",
  "effective",
  "hit",
  "latency",
  "throughput",
]

const sortFieldLabels: Record<SortField, string> = {
  name: "Provider name",
  input: "Input price",
  output: "Output price",
  cache: "Cache read",
  effective: "Effective price",
  hit: "Cache hit rate",
  latency: "Latency",
  throughput: "Throughput",
}

export function providerSortFieldLabel(field: SortField): string {
  return sortFieldLabels[field]
}

export function nextProviderSortField(field: SortField): SortField {
  const index = providerSortFields.indexOf(field)
  return providerSortFields[(index + 1 + providerSortFields.length) % providerSortFields.length]
}

export function defaultSortDirection(field: SortField): SortDirection {
  return field === "hit" || field === "throughput" ? "desc" : "asc"
}

export interface SortDirectionOption {
  value: SortDirection
  label: string
}

export function providerSortDirectionOptions(field: SortField): ReadonlyArray<SortDirectionOption> {
  if (field === "name") {
    return [{ value: "asc", label: "A–Z" }, { value: "desc", label: "Z–A" }]
  }
  return [{ value: "asc", label: "Lowest first" }, { value: "desc", label: "Highest first" }]
}

export function providerSortDirectionLabel(sort: ProviderSort): string {
  const options = providerSortDirectionOptions(sort.field)
  return (options.find((option) => option.value === sort.direction) ?? options[0]).label
}

export function nextProviderSortDirection(sort: ProviderSort): ProviderSort {
  return { ...sort, direction: sort.direction === "asc" ? "desc" : "asc" }
}

function numeric(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined
  const result = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value)
  return Number.isFinite(result) ? result : undefined
}

const sortKeys: Record<Exclude<SortField, "name">, keyof ProviderInfo> = {
  input: "promptPrice",
  output: "completionPrice",
  cache: "cacheReadPrice",
  effective: "effectivePrice",
  hit: "cacheHitRate",
  latency: "latency",
  throughput: "throughput",
}

function compareLabels(a: ProviderInfo, b: ProviderInfo): number {
  return a.name.localeCompare(b.name) || (a.variantLabel ?? "").localeCompare(b.variantLabel ?? "")
}

export function sortProviders(providers: ProviderInfo[], sort: ProviderSort = defaultProviderSort): ProviderInfo[] {
  const result = [...providers]
  if (sort.field === "name") {
    const sign = sort.direction === "asc" ? 1 : -1
    return result.sort((a, b) => sign * compareLabels(a, b))
  }
  const key = sortKeys[sort.field]
  const sign = sort.direction === "asc" ? 1 : -1
  return result.sort((a, b) => {
    const left = numeric(a[key] as string | number | null | undefined)
    const right = numeric(b[key] as string | number | null | undefined)
    if (left === undefined && right === undefined) return compareLabels(a, b)
    if (left === undefined) return 1
    if (right === undefined) return -1
    return (left - right) * sign || compareLabels(a, b)
  })
}

export type PriceExtremes = Record<PriceKey, { min?: number; max?: number }>

export function priceExtremes(providers: ProviderInfo[]): PriceExtremes {
  const result: PriceExtremes = {
    promptPrice: {},
    completionPrice: {},
    cacheReadPrice: {},
    effectivePrice: {},
    cacheHitRate: {},
  }
  for (const key of Object.keys(result) as PriceKey[]) {
    const values = providers.map((provider) => numeric(provider[key])).filter((value): value is number => value !== undefined)
    if (values.length === 0) continue
    result[key] = { min: Math.min(...values), max: Math.max(...values) }
  }
  return result
}

export function priceExtreme(
  provider: ProviderInfo,
  key: PriceKey,
  extremes: PriceExtremes,
  higherIsBetter = false,
): PriceExtreme {
  const value = numeric(provider[key])
  const { min, max } = extremes[key]
  if (value === undefined || min === undefined || max === undefined || min === max) return undefined
  if (value === min) return higherIsBetter ? "most-expensive" : "cheapest"
  if (value === max) return higherIsBetter ? "cheapest" : "most-expensive"
  return undefined
}
