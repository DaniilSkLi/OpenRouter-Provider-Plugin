import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { activeOpenRouterKey, type CredentialLike } from "./credentials.ts"
import { formatPrice, metricsLine } from "./format.ts"
import { isOpenRouterModel, normalizeModelID, shortModelID } from "./model.ts"
import { requestServiceTier } from "./openrouter.ts"
import {
  defaultProviderSort,
  descendantEndpointTags,
  priceExtreme,
  priceExtremes,
  providerLabel,
  providerSortDirectionOptions,
  providerSortFields,
  providerSortFieldLabel,
  sortProviders,
} from "./providers.ts"
import type { PriceKey, ProviderSort, SortField } from "./providers.ts"
import type { ProviderInfo } from "./types.ts"

interface ProvidersResult {
  modelID: string | null
  providers: ProviderInfo[]
  selected: string | null
}

type ModelKind = "openrouter" | "other" | "unknown"

interface CurrentModel {
  kind: ModelKind
  id: string
}

interface PanelState {
  key: string
  fallbackModel: string | null
  providers: ProviderInfo[]
  selected: string | null
  sort: ProviderSort
  loading: boolean
  saving: boolean
  error: string
  updatedAt?: number
  generation: number
}

type PriceColor = "status-success" | "status-danger" | "text-base"

function message(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message)
  if (typeof error === "string") return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function rpcMessage(response: ServerResponse): string {
  const body = response.json as Record<string, unknown> | undefined
  if (body && typeof body === "object") {
    if (typeof body.message === "string" && body.message) return body.message
    if (typeof body.error === "string" && body.error) return body.error
  }
  return response.error || response.text || `Request failed (${response.status})`
}

function rpcOutput<T>(response: ServerResponse): T {
  const body = response.json as Record<string, unknown> | undefined
  if (body && typeof body === "object" && "output" in body) return body.output as T
  return body as T
}

async function openRouterKey(Server: ServerService): Promise<string | undefined> {
  try {
    const response = await Server.RequestAsync<unknown>("GET", "/api/credential")
    if (!response.ok) return undefined
    const body = response.json as { data?: CredentialLike[] } | CredentialLike[] | undefined
    const credentials = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : []
    return activeOpenRouterKey(credentials)
  } catch {
    return undefined
  }
}

function currentModel(Composer: ComposerService): CurrentModel {
  const model = Composer.Model()
  if (!model) return { kind: "unknown", id: "" }
  return isOpenRouterModel(model.providerId, model.modelId)
    ? { kind: "openrouter", id: normalizeModelID(model.modelId) }
    : { kind: "other", id: `${model.providerId}/${model.modelId}` }
}

function modelKey(model: CurrentModel): string {
  return `${model.kind}:${model.id}`
}

function shownModelID(state: PanelState, model: CurrentModel): string {
  if (model.kind === "openrouter") return model.id
  return model.kind === "unknown" ? state.fallbackModel ?? "" : ""
}

function createState(): PanelState {
  return {
    key: "",
    fallbackModel: null,
    providers: [],
    selected: null,
    sort: defaultProviderSort,
    loading: false,
    saving: false,
    error: "",
    updatedAt: undefined,
    generation: 0,
  }
}

function priceColor(provider: ProviderInfo, key: PriceKey, extremes: ReturnType<typeof priceExtremes>): PriceColor {
  const extreme = priceExtreme(provider, key, extremes)
  if (extreme === "cheapest") return "status-success"
  if (extreme === "most-expensive") return "status-danger"
  return "text-base"
}

export default plugin.defineWindow((ctx) => {
  const Composer = ctx.GetService("Composer")
  const Server = ctx.GetService("Server")
  const Toast = ctx.GetService("Toast")
  const changed = ctx.CreateSignal()
  const states = new Map<string, PanelState>()

  const configured = Number(ctx.options.refreshIntervalMs ?? 60_000)
  const refreshIntervalMs = Number.isFinite(configured) ? Math.max(15_000, configured) : 60_000

  function startLoad(state: PanelState, model: CurrentModel) {
    const generation = ++state.generation
    state.loading = true
    state.error = ""
    const request = model.kind === "openrouter" ? { modelID: model.id } : {}
    void (async () => {
      try {
        const apiKey = await openRouterKey(Server)
        const response = await Server.RpcAsync<unknown>("opencode-openrouter-provider", "providers", {
          ...request,
          ...(apiKey ? { apiKey } : {}),
        })
        if (generation !== state.generation) return
        if (!response.ok) throw new Error(rpcMessage(response))
        const value = rpcOutput<ProvidersResult>(response)
        state.fallbackModel = model.kind === "unknown" ? value.modelID : null
        state.providers = Array.isArray(value.providers) ? value.providers : []
        state.selected = value.selected ?? null
        state.updatedAt = Date.now()
      } catch (reason) {
        if (generation !== state.generation) return
        state.error = message(reason)
      } finally {
        if (generation === state.generation) {
          state.loading = false
          changed.Fire()
        }
      }
    })()
  }

  function syncModel(state: PanelState, model: CurrentModel) {
    const key = modelKey(model)
    if (state.key === key) return
    state.key = key
    state.fallbackModel = null
    state.providers = []
    state.selected = null
    state.updatedAt = undefined
    state.error = ""
    state.loading = false
    state.generation++
    if (model.kind !== "other") startLoad(state, model)
  }

  function refresh(state: PanelState, model: CurrentModel) {
    if (model.kind === "other" || state.loading || state.saving) return
    startLoad(state, model)
    changed.Fire()
  }

  async function choose(state: PanelState, model: CurrentModel, provider?: ProviderInfo) {
    const id = shownModelID(state, model)
    if (!id || state.saving) return
    const key = state.key
    state.saving = true
    changed.Fire()
    try {
      if (provider) {
        const response = await Server.RpcAsync<unknown>("opencode-openrouter-provider", "select", {
          modelID: id,
          provider: provider.slug,
          providerName: provider.name,
          match: "exact",
          serviceTier: requestServiceTier(provider.endpointTag, provider.serviceTier),
          ignoreTags: descendantEndpointTags(state.providers, provider.slug),
        })
        if (!response.ok) throw new Error(rpcMessage(response))
        if (state.key === key) state.selected = provider.slug
        Toast.Success(
          `${providerLabel(provider)} selected`,
          `${shortModelID(id)} will use only this provider. Fallbacks are disabled.`,
        )
      } else {
        const response = await Server.RpcAsync<unknown>("opencode-openrouter-provider", "clear", { modelID: id })
        if (!response.ok) throw new Error(rpcMessage(response))
        if (state.key === key) state.selected = null
        Toast.Info("Automatic routing restored", `${shortModelID(id)} will use OpenRouter's normal routing and fallbacks.`)
      }
    } catch (reason) {
      Toast.Error("Could not save provider selection", message(reason))
    } finally {
      state.saving = false
      changed.Fire()
    }
  }

  function priceBlock(provider: ProviderInfo, key: PriceKey, title: string, color: PriceColor) {
    return ui.col({ key, gap: 1, minW: 0 }, [
      ui.text(title, { size: 10, color: "text-weak" }),
      ui.text(formatPrice(provider[key]), { size: 11, weight: "medium", color, tabular: true }),
    ])
  }

  function providerOption(view: View, state: PanelState, model: CurrentModel, provider: ProviderInfo, extremes: ReturnType<typeof priceExtremes>) {
    const active = state.selected === provider.slug
    const metrics = metricsLine(provider)
    return ui.option(
      {
        key: provider.slug,
        selected: active,
        disabled: state.saving,
        fill: active ? "surface-selected" : "surface-1",
        border: active ? "border-focus" : "border-weak",
        borderWidth: 1,
        radius: 8,
        pad: 11,
        gap: 8,
        onPress: view.Handler(() => void choose(state, model, provider)),
      },
      [
        ui.row({ gap: 8, align: "center", wrap: true, minW: 0 }, [
          ui.text(active ? "●" : "○", { color: active ? "status-success" : "text-weak" }),
          ui.text(provider.name, { size: 12, weight: "semibold", wrap: true }),
          provider.variantLabel ? ui.badge({ text: provider.variantLabel, variant: "subtle" }) : null,
        ]),
        ui.row({ gap: 14, wrap: true, minW: 0 }, [
          priceBlock(provider, "promptPrice", "Input /M", priceColor(provider, "promptPrice", extremes)),
          priceBlock(provider, "completionPrice", "Output /M", priceColor(provider, "completionPrice", extremes)),
          priceBlock(provider, "cacheReadPrice", "Cache read /M", priceColor(provider, "cacheReadPrice", extremes)),
        ]),
        metrics !== "Metrics unavailable" ? ui.text(metrics, { size: 10, color: "text-weak" }) : null,
      ],
    )
  }

  function renderPanel(view: View, props: PanelProps): UiNode | null {
    const stateKey = `${props.sessionId}:${props.directory}`
    const stored = states.get(stateKey) ?? createState()
    states.set(stateKey, stored)

    const model = currentModel(Composer)
    const key = modelKey(model)
    if (stored.key !== key) syncModel(stored, model)
    const state = stored
    const modelID = shownModelID(state, model)

    return view.Memo(
      "openrouter-provider",
      `${stateKey}|${key}|${changed.Version()}|${view.dark}|${modelID}|${props.width}`,
      () => {
        const positions = sortProviders(state.providers, state.sort)
        const extremes = priceExtremes(state.providers)
        const automaticSelected = state.selected === null
        const fieldOptions = providerSortFields.map((field) => ({ value: field, label: providerSortFieldLabel(field) }))
        const directionOptions = providerSortDirectionOptions(state.sort.field).map((option) => ({
          value: option.value,
          label: option.label,
        }))

        const content: UiNode[] = [
          ui.row({ w: "full", gap: 8, align: "start", justify: "between" }, [
            ui.col({ gap: 3, minW: 0, grow: 1 }, [
              ui.text("Provider routing", { size: 13, weight: "semibold" }),
              ui.text(modelID ? shortModelID(modelID, 70) : "No OpenRouter model selected", { size: 11, color: "text-weak" }),
            ]),
            ui.iconButton({
              icon: "refresh",
              label: "Refresh OpenRouter providers",
              size: "small",
              disabled: !modelID || state.loading || state.saving,
              onPress: view.Handler(() => refresh(state, model)),
            }),
          ]),
        ]

        if (state.error) content.push(ui.text(state.error, { size: 12, color: "status-danger", role: "alert" }))

        if (!modelID) {
          content.push(
            ui.text("Select an OpenRouter model in the composer to compare and pin its upstream providers.", {
              size: 12,
              color: "text-weak",
            }),
          )
        } else {
          content.push(
            ui.row({ w: "full", gap: 10, align: "center", justify: "between" }, [
              ui.text("Sort providers by", { size: 11, color: "text-weak" }),
              ui.select({
                key: "sort-field",
                w: "70%",
                value: state.sort.field,
                options: fieldOptions,
                onChange: view.Handler((event) => {
                  const field = event.value as SortField | undefined
                  if (!field || !providerSortFields.includes(field)) return
                  state.sort = { ...state.sort, field }
                  changed.Fire()
                }),
              }),
            ]),
            ui.row({ w: "full", gap: 10, align: "center", justify: "between" }, [
              ui.text("Order", { size: 11, color: "text-weak" }),
              ui.select({
                key: "sort-order",
                w: "70%",
                value: state.sort.direction,
                options: directionOptions,
                onChange: view.Handler((event) => {
                  const direction = event.value
                  if (direction !== "asc" && direction !== "desc") return
                  state.sort = { ...state.sort, direction }
                  changed.Fire()
                }),
              }),
            ]),
            ui.listbox({ w: "full", gap: 8 }, [
              ui.option(
                {
                  key: "automatic",
                  selected: automaticSelected,
                  disabled: state.saving,
                  fill: automaticSelected ? "surface-selected" : "surface-1",
                  border: automaticSelected ? "border-focus" : "border-weak",
                  borderWidth: 1,
                  radius: 8,
                  pad: 11,
                  gap: 6,
                  onPress: view.Handler(() => void choose(state, model)),
                },
                [
                  ui.row({ gap: 8, align: "center" }, [
                    ui.text(automaticSelected ? "●" : "○", { color: automaticSelected ? "status-success" : "text-weak" }),
                    ui.text("Automatic routing", { size: 12, weight: "semibold" }),
                  ]),
                  ui.text("OpenRouter chooses the provider and permits fallbacks.", { size: 11, color: "text-weak" }),
                ],
              ),
              ...positions.map((provider) => providerOption(view, state, model, provider, extremes)),
            ]),
          )
          if (state.loading && state.providers.length === 0) {
            content.push(
              ui.row({ gap: 8, align: "center" }, [
                ui.loader({ size: 14 }),
                ui.text("Loading live provider data…", { size: 12, color: "text-weak" }),
              ]),
            )
          }
          if (!state.loading && !state.error && state.providers.length === 0) {
            content.push(ui.text("No providers were reported for this model.", { size: 12, color: "text-weak" }))
          }
          if (state.updatedAt && state.providers.length > 0) {
            content.push(
              ui.text(
                "Prices are USD per million tokens. Throughput, latency, and uptime are rolling 30-minute metrics when available.",
                { size: 10, color: "text-weak" },
              ),
            )
          }
        }

        return ui.col(
          {
            w: "full",
            h: "full",
            pad: 12,
            gap: 12,
            fill: "bg-base",
            scrollY: true,
            role: "region",
            label: "OpenRouter provider selection",
          },
          content,
        )
      },
    )
  }

  setInterval(() => {
    const model = currentModel(Composer)
    if (model.kind === "other") return
    const key = modelKey(model)
    let refreshed = false
    for (const state of states.values()) {
      if (state.key !== key || state.loading || state.saving) continue
      startLoad(state, model)
      refreshed = true
    }
    if (refreshed) changed.Fire()
  }, refreshIntervalMs)

  ctx.AddPanel({
    id: "providers",
    title: "OpenRouter",
    description: "Compare live prices and pin an upstream provider",
    icon: "providers",
    order: 50,
    wide: true,
    fallback: true,
    mobile: { title: "OpenRouter", order: 50, kind: "drawer", icon: "providers" },
    render: (view, props) => renderPanel(view, props),
  })
})