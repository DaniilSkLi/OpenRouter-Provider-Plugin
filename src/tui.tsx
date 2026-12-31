/** @jsxImportSource @opentui/solid */
import type { Plugin } from "@opencode/plugin/tui"
import type { Context } from "@opencode/plugin/tui/context"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { openRouterKey } from "./credentials.ts"
import { formatCacheHitRate, formatEffectivePrice, formatPrice, metricsLine } from "./format.ts"
import { isOpenRouterModel, normalizeModelID, shortModelID } from "./model.ts"
import { fetchProviders, requestServiceTier } from "./openrouter.ts"
import {
  defaultProviderSort,
  defaultSortDirection,
  descendantEndpointTags,
  nextProviderSortDirection,
  nextProviderSortField,
  priceExtreme,
  priceExtremes,
  providerLabel,
  providerSortDirectionLabel,
  providerSortFieldLabel,
  sortProviders,
} from "./providers.ts"
import type { PriceKey, ProviderSort } from "./providers.ts"
import {
  clearProvider,
  getMatchMode,
  getRoutingSettings,
  getSelection,
  mostRecentOpenRouterModel,
  readState,
  selectProvider,
  setMatchMode,
  setRoutingSettings,
} from "./state.ts"
import type { SelectionDetails } from "./state.ts"
import type { MatchMode, ProviderInfo, RoutingSettings, RoutingVariant, ServiceTier } from "./types.ts"

const serviceTierOptions: ReadonlyArray<{ value?: ServiceTier; label: string; description: string }> = [
  { value: undefined, label: "auto", description: "Leave inherited service tier untouched" },
  { value: "default", label: "default (standard)", description: "Use standard endpoints only" },
  { value: "flex", label: "flex", description: "Use the lower-priority flex tier" },
  { value: "priority", label: "priority (fast)", description: "Prefer the priority/fast tier" },
  { value: "ultrafast", label: "ultrafast", description: "Prefer the ultrafast tier" },
]

const routingVariantOptions: ReadonlyArray<{ value?: RoutingVariant; label: string; description: string }> = [
  { value: undefined, label: "none", description: "Leave the model's routing variant untouched" },
  { value: "nitro", label: '":nitro" (fastest)', description: "Prioritize throughput and admit priority endpoints" },
  { value: "floor", label: '":floor" (cheapest)', description: "Prioritize low price and admit flex endpoints" },
  { value: "exacto", label: '":exacto" (tool-calling)', description: "Sort by tool-calling quality signals" },
]

function serviceTierOption(value?: ServiceTier) {
  return serviceTierOptions.find((option) => option.value === value) ?? serviceTierOptions[0]
}

function routingVariantOption(value?: RoutingVariant) {
  return routingVariantOptions.find((option) => option.value === value) ?? routingVariantOptions[0]
}

function serviceTierLabel(value?: ServiceTier): string {
  return serviceTierOption(value).label
}

function routingVariantLabel(value?: RoutingVariant): string {
  return routingVariantOption(value).label
}

function nextServiceTier(value?: ServiceTier): ServiceTier | undefined {
  const index = serviceTierOptions.findIndex((option) => option.value === value)
  return serviceTierOptions[(index + 1) % serviceTierOptions.length].value
}

function nextRoutingVariant(value?: RoutingVariant): RoutingVariant | undefined {
  const index = routingVariantOptions.findIndex((option) => option.value === value)
  return routingVariantOptions[(index + 1) % routingVariantOptions.length].value
}

function scopeLabel(match: MatchMode): string {
  return match === "exact" ? "Exact endpoint" : "Endpoint + children"
}

function selectionDetails(provider: ProviderInfo, providers: ProviderInfo[], match: MatchMode): SelectionDetails {
  return match === "exact"
    ? {
        match,
        serviceTier: requestServiceTier(provider.endpointTag, provider.serviceTier),
        ignoreTags: descendantEndpointTags(providers, provider.slug),
      }
    : { match }
}

function applyMatchMode(modelID: string, match: MatchMode, providers: ProviderInfo[]): void {
  setMatchMode(modelID, match)
  const selection = getSelection(modelID)
  if (!selection) return
  const provider = providers.find((item) => item.slug === selection.provider)
  if (!provider) return
  selectProvider(modelID, selection.provider, selection.providerName, selectionDetails(provider, providers, match))
}

function currentSessionID(ctx: Context): string | undefined {
  const route = ctx.ui.router.current()
  return route.type === "session" ? route.sessionID : undefined
}

function currentModel(ctx: Context, sessionID?: string): string {
  const current = ctx.ui.model.current()
  // A defined non-OpenRouter selection wins: never fall back over an explicit choice.
  if (current) return isOpenRouterModel(current.providerID, current.modelID) ? normalizeModelID(current.modelID) : ""
  if (sessionID) {
    const remembered = readState().sessions[sessionID]
    if (remembered) return isOpenRouterModel(remembered.providerID, remembered.modelID) ? remembered.modelID : ""

    const messages = ctx.data.session.message.list(sessionID)
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index]
      if (message.type !== "assistant") continue
      return isOpenRouterModel(message.model.providerID, message.model.id) ? normalizeModelID(message.model.id) : ""
    }
  }
  // New sessions have no durable model until the first message, so the host can report
  // nothing; the most recently used OpenRouter model is what the session will send with.
  return mostRecentOpenRouterModel() ?? ""
}

function toast(ctx: Context, message: string, variant: "success" | "error" | "info" = "success"): void {
  ctx.ui.toast.show({ message, variant, duration: 4000 })
}

function choose(ctx: Context, modelID: string, provider?: ProviderInfo, match: MatchMode = "exact", providers: ProviderInfo[] = []): void {
  try {
    if (provider) {
      selectProvider(modelID, provider.slug, provider.name, selectionDetails(provider, providers, match))
      toast(ctx, `${shortModelID(modelID)} pinned to ${providerLabel(provider)}. Fallbacks disabled.`)
    } else {
      clearProvider(modelID)
      toast(ctx, `${shortModelID(modelID)} restored to automatic OpenRouter routing.`, "info")
    }
  } catch (error) {
    toast(ctx, `Could not save provider selection: ${String(error)}`, "error")
  }
}

async function openDialog(
  ctx: Context,
  sort: ProviderSort = defaultProviderSort,
  loadedProviders?: ProviderInfo[],
): Promise<void> {
  const modelID = currentModel(ctx, currentSessionID(ctx))
  if (!modelID) {
    await ctx.ui.dialog.select({
      title: "OpenRouter Provider",
      options: [{
        title: "No recent OpenRouter model",
        value: undefined,
        description: "Select an OpenRouter model in the composer. After it has been used once, /openrouter can use it in new sessions.",
      }],
    })
    return
  }

  try {
    const providers = loadedProviders ?? await fetchProviders(modelID, { apiKey: await openRouterKey(ctx.client, process.env) })
    const selected = getSelection(modelID)?.provider
    const routing = getRoutingSettings(modelID)
    const match = getMatchMode(modelID)
    type Choice = {
      provider?: ProviderInfo
      changeSortField?: boolean
      changeOrder?: boolean
      changeScope?: boolean
      changeTier?: boolean
      changeVariant?: boolean
    }
    const options = [
      {
        title: `${selected ? "○" : "●"} Automatic routing`,
        value: {} as Choice,
        description: "Let OpenRouter choose and fail over normally",
      },
      {
        title: `Service tier: ${serviceTierLabel(routing.serviceTier)}`,
        value: { changeTier: true } as Choice,
        description: serviceTierOption(routing.serviceTier).description,
      },
      {
        title: `Variant: ${routingVariantLabel(routing.variant)}`,
        value: { changeVariant: true } as Choice,
        description: routingVariantOption(routing.variant).description,
      },
      {
        title: `Pin scope: ${scopeLabel(match)}`,
        value: { changeScope: true } as Choice,
        description: match === "exact"
          ? "Route only to the selected endpoint"
          : "Allow the selected endpoint or any descendant under its slug prefix",
      },
      {
        title: `Sort by: ${providerSortFieldLabel(sort.field)}`,
        value: { changeSortField: true } as Choice,
        description: "Click to cycle through provider fields",
      },
      {
        title: `Order: ${providerSortDirectionLabel(sort)}`,
        value: { changeOrder: true } as Choice,
        description: "Click to reverse the sort direction",
      },
      ...sortProviders(providers, sort).map((provider) => ({
        title: `${selected === provider.slug ? "●" : "○"} ${providerLabel(provider)}${provider.variantCount > 1 ? ` (+${provider.variantCount - 1})` : ""}`,
        value: { provider } as Choice,
        description: `Effective ${formatEffectivePrice(provider.effectivePrice)} /M · In ${formatPrice(provider.promptPrice)} · Out ${formatPrice(provider.completionPrice)} /M · Cache read ${formatPrice(provider.cacheReadPrice)} /M · Hit ${formatCacheHitRate(provider.cacheHitRate)}`,
        footer: metricsLine(provider),
      })),
    ]
    const selection = ctx.ui.dialog.select({
      title: `OpenRouter — ${shortModelID(modelID, 60)}`,
      placeholder: "Search providers...",
      options,
    })
    ctx.ui.dialog.set({ size: "xlarge" })
    const choice = await selection
    if (choice?.changeSortField) {
      const field = nextProviderSortField(sort.field)
      await openDialog(ctx, { field, direction: defaultSortDirection(field) }, providers)
    } else if (choice?.changeOrder) {
      await openDialog(ctx, nextProviderSortDirection(sort), providers)
    } else if (choice?.changeScope) {
      applyMatchMode(modelID, match === "exact" ? "prefix" : "exact", providers)
      await openDialog(ctx, sort, providers)
    } else if (choice?.changeTier) {
      setRoutingSettings(modelID, { serviceTier: nextServiceTier(routing.serviceTier) ?? null })
      await openDialog(ctx, sort, providers)
    } else if (choice?.changeVariant) {
      setRoutingSettings(modelID, { variant: nextRoutingVariant(routing.variant) ?? null })
      await openDialog(ctx, sort, providers)
    } else if (choice) {
      choose(ctx, modelID, choice.provider, getMatchMode(modelID), providers)
    }
  } catch (error) {
    await ctx.ui.dialog.alert({
      title: "OpenRouter Provider",
      message: `Could not load providers: ${String(error)}`,
    })
  }
}

function ProviderPanel(props: { ctx: Context; sessionID: string; refreshIntervalMs: number }) {
  const { ctx } = props
  const theme = () => ctx.theme
  const [open, setOpen] = createSignal(true)
  const [providers, setProviders] = createSignal<ProviderInfo[]>([])
  const [sort, setSort] = createSignal<ProviderSort>(defaultProviderSort)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal("")
  const [refresh, setRefresh] = createSignal(0)
  const [selectionVersion, setSelectionVersion] = createSignal(0)
  const [updatedAt, setUpdatedAt] = createSignal<number>()
  let request = 0

  const modelID = createMemo(() => {
    refresh()
    return currentModel(ctx, props.sessionID)
  })
  const selected = createMemo(() => {
    selectionVersion()
    refresh()
    const id = modelID()
    return id ? getSelection(id) : undefined
  })
  const routing = createMemo<RoutingSettings>(() => {
    selectionVersion()
    const id = modelID()
    return id ? getRoutingSettings(id) : {}
  })
  const match = createMemo<MatchMode>(() => {
    selectionVersion()
    const id = modelID()
    return id ? getMatchMode(id) : "exact"
  })
  const sortedProviders = createMemo(() => sortProviders(providers(), sort()))
  const extremes = createMemo(() => priceExtremes(providers()))

  createEffect(() => {
    const id = modelID()
    const generation = ++request
    setProviders([])
    setError("")
    setUpdatedAt(undefined)
    if (!id) return
    setLoading(true)
    void openRouterKey(ctx.client, process.env).then((apiKey) => fetchProviders(id, { apiKey })).then((result) => {
      if (generation !== request) return
      setProviders(result)
      setUpdatedAt(Date.now())
    }).catch((reason) => {
      if (generation === request) setError(String(reason))
    }).finally(() => {
      if (generation === request) setLoading(false)
    })
  })

  createEffect(() => {
    const timer = setInterval(() => setRefresh((value) => value + 1), props.refreshIntervalMs)
    onCleanup(() => clearInterval(timer))
  })

  const select = (provider?: ProviderInfo) => {
    const id = modelID()
    if (!id) return
    choose(ctx, id, provider, match(), providers())
    setSelectionVersion((value) => value + 1)
  }

  const cycleServiceTier = () => {
    const id = modelID()
    if (!id) return
    setRoutingSettings(id, { serviceTier: nextServiceTier(routing().serviceTier) ?? null })
    setSelectionVersion((value) => value + 1)
  }

  const cycleVariant = () => {
    const id = modelID()
    if (!id) return
    setRoutingSettings(id, { variant: nextRoutingVariant(routing().variant) ?? null })
    setSelectionVersion((value) => value + 1)
  }

  const cycleMatch = () => {
    const id = modelID()
    if (!id) return
    applyMatchMode(id, match() === "exact" ? "prefix" : "exact", providers())
    setSelectionVersion((value) => value + 1)
  }

  return (
    <Show when={modelID()}>
    <box flexDirection="column" paddingTop={1} width="100%">
      <box flexDirection="row" gap={1} onMouseDown={() => setOpen((value) => !value)}>
        <text fg={theme().text.base}>{open() ? "▼" : "▶"}</text>
        <text fg={theme().text.action.primary.base}><b>OpenRouter Provider</b></text>
        <text
          fg={theme().text.muted}
          onMouseDown={(event) => {
            event.stopPropagation()
            setRefresh((value) => value + 1)
          }}
        >↻</text>
      </box>
      <Show when={open()}>
          <text fg={theme().text.muted} wrapMode="none">{shortModelID(modelID())}</text>
          <box flexDirection="column" onMouseDown={() => select()}>
            <text fg={selected() ? theme().text.base : theme().text.feedback.success.base}>
              {selected() ? "○ Automatic routing" : "● Automatic routing · fallbacks on"}
            </text>
            <box
              flexDirection="row"
              gap={1}
              onMouseDown={(event) => {
                event.stopPropagation()
                cycleServiceTier()
              }}
            >
              <text fg={theme().text.muted}>Service tier:</text>
              <text fg={theme().text.action.primary.base}>{serviceTierLabel(routing().serviceTier)} ▾</text>
            </box>
            <box
              flexDirection="row"
              gap={1}
              onMouseDown={(event) => {
                event.stopPropagation()
                cycleVariant()
              }}
            >
              <text fg={theme().text.muted}>Variant:</text>
              <text fg={theme().text.action.primary.base}>{routingVariantLabel(routing().variant)} ▾</text>
            </box>
          </box>
          <text fg={theme().text.action.primary.base}>Endpoints ({sortedProviders().length}): </text>
          <box flexDirection="row" gap={1} onMouseDown={cycleMatch}>
            <text fg={theme().text.muted}>Pin scope:</text>
            <text fg={theme().text.action.primary.base}>{scopeLabel(match())} ▾</text>
          </box>
          <box flexDirection="row" gap={1} onMouseDown={() => setSort((value) => {
            const field = nextProviderSortField(value.field)
            return { field, direction: defaultSortDirection(field) }
          })}>
            <text fg={theme().text.muted}>Sort by:</text>
            <text fg={theme().text.action.primary.base}>{providerSortFieldLabel(sort().field)} ▾</text>
          </box>
          <box flexDirection="row" gap={1} onMouseDown={() => setSort((value) => nextProviderSortDirection(value))}>
            <text fg={theme().text.muted}>Order:</text>
            <text fg={theme().text.action.primary.base}>{providerSortDirectionLabel(sort())} ▾</text>
          </box>
          <Show when={loading()}><text fg={theme().text.muted}>Loading live metrics…</text></Show>
          <Show when={error()}><text fg={theme().text.feedback.error.base}>{error()}</text></Show>
          <Show when={!loading() && !error() && providers().length === 0}>
            <text fg={theme().text.muted}>No providers reported.</text>
          </Show>
          <For each={sortedProviders()}>
            {(provider) => {
              const active = () => selected()?.provider === provider.slug
              const color = (key: PriceKey, higherIsBetter = false) => {
                const extreme = priceExtreme(provider, key, extremes(), higherIsBetter)
                return extreme === "cheapest" ? theme().text.feedback.success.base : extreme === "most-expensive" ? theme().text.feedback.error.base : theme().text.base
              }
              return (
                <box flexDirection="column" paddingTop={1} onMouseDown={() => select(provider)}>
                  <text fg={active() ? theme().text.feedback.success.base : provider.status !== undefined && provider.status !== 0 ? theme().text.feedback.error.base : theme().text.base} wrapMode="none">
                    {active() ? "●" : "○"} {providerLabel(provider)}{provider.variantCount > 1 ? ` +${provider.variantCount - 1}` : ""}
                  </text>
                  <box flexDirection="column" paddingLeft={2}>
                    <text fg={color("effectivePrice")}>Effective {formatEffectivePrice(provider.effectivePrice)} /M</text>
                    <text fg={color("promptPrice")}>In {formatPrice(provider.promptPrice)} /M</text>
                    <text fg={color("completionPrice")}>Out {formatPrice(provider.completionPrice)} /M</text>
                    <text fg={color("cacheReadPrice")}>Cache read {formatPrice(provider.cacheReadPrice)} /M</text>
                    <text fg={color("cacheHitRate", true)}>Cache hit rate {formatCacheHitRate(provider.cacheHitRate)}</text>
                    <text fg={theme().text.muted} wrapMode="none">{metricsLine(provider)}</text>
                  </box>
                </box>
              )
            }}
          </For>
          <Show when={updatedAt()}>
            <text fg={theme().text.muted}>30m metrics · click to pin</text>
        </Show>
      </Show>
    </box>
    </Show>
  )
}

const setup: Plugin.Definition["setup"] = async (ctx) => {
  const configured = Number(ctx.options.refreshIntervalMs)
  const refreshIntervalMs = Number.isFinite(configured) ? Math.max(15_000, configured) : 60_000
  ctx.keymap.layer(() => ({
    mode: "global",
    commands: [{
      id: "openrouter.provider.select",
      title: "OpenRouter: Select upstream provider",
      description: "Compare live providers and pin one without fallbacks",
      group: "Provider",
      palette: true,
      slash: { name: "openrouter", aliases: ["or-provider"] },
      run: () => openDialog(ctx),
    }],
  }))
  ctx.ui.slot({
    append: "sidebar.content",
    render: (input) => <ProviderPanel ctx={ctx} sessionID={input.sessionID} refreshIntervalMs={refreshIntervalMs} />,
  })
}

export default { id: "opencode-openrouter-provider", setup } satisfies Plugin.Definition
