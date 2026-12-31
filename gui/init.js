"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/gui.ts
var gui_exports = {};
__export(gui_exports, {
  default: () => gui_default
});
module.exports = __toCommonJS(gui_exports);
var import_plugin = __toESM(require("@opencode/plugin"), 1);
var import_ui = __toESM(require("@opencode/ui"), 1);

// src/credentials.ts
function activeOpenRouterKey(credentials) {
  const credential = credentials.find(
    (item) => item.active && item.integrationID?.toLowerCase() === "openrouter" && item.value?.type === "key" && item.value.key
  );
  return credential?.value?.key;
}

// src/format.ts
var finite = (value) => typeof value === "number" && Number.isFinite(value);
function formatPrice(value) {
  if (value === void 0 || value === "") return "\u2014";
  const perMillion = Number(value) * 1e6;
  if (!Number.isFinite(perMillion)) return "\u2014";
  if (perMillion === 0) return "$0";
  if (perMillion < 1) {
    const trimmed = perMillion.toFixed(perMillion < 0.01 ? 5 : 3).replace(/0+$/, "").replace(/\.$/, "");
    const formatted = perMillion >= 0.01 ? trimmed.replace(/(\.\d)$/, (match) => `${match}0`) : trimmed;
    return `$${formatted}`;
  }
  return `$${perMillion.toFixed(2)}`;
}
function formatThroughput(value) {
  if (!finite(value) || value < 0) return "\u2014";
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} t/s`;
}
function formatLatency(value) {
  if (!finite(value) || value < 0) return "\u2014";
  const seconds = value > 100 ? value / 1e3 : value;
  if (seconds < 1) return `${Math.round(seconds * 1e3)}ms`;
  return `${seconds.toFixed(seconds < 10 ? 2 : 1)}s`;
}
function formatUptime(value) {
  if (!finite(value)) return "\u2014";
  return `${value.toFixed(value === 100 ? 0 : 1)}%`;
}
function metricsLine(provider) {
  const uptime = provider.uptime30m ?? provider.uptime1d;
  const window = provider.uptime30m == null && provider.uptime1d != null ? " 1d" : "";
  const values = [
    formatThroughput(provider.throughput),
    formatLatency(provider.latency),
    finite(uptime) ? `${formatUptime(uptime)} up${window}` : void 0
  ].filter((value) => value !== void 0 && value !== "\u2014");
  return values.length ? values.join(" \xB7 ") : "Metrics unavailable";
}

// src/model.ts
var ROUTING_VARIANTS = /* @__PURE__ */ new Set(["nitro", "floor", "exacto", "online"]);
function stripRoutingVariants(value) {
  const [base, ...suffixes] = value.trim().split(":");
  return [base, ...suffixes.filter((suffix) => !ROUTING_VARIANTS.has(suffix.toLowerCase()))].join(":");
}
function normalizeModelID(value) {
  let id = value.trim();
  if (id.toLowerCase().startsWith("openrouter/")) id = id.slice("openrouter/".length);
  if (id.startsWith("~")) id = id.slice(1);
  return stripRoutingVariants(id);
}
function isOpenRouterModel(providerID, modelID) {
  return providerID.toLowerCase() === "openrouter" && normalizeModelID(modelID).includes("/");
}
function shortModelID(modelID, maxLength = 34) {
  const id = normalizeModelID(modelID);
  if (id.length <= maxLength) return id;
  const slash = id.indexOf("/");
  const author = slash >= 0 ? id.slice(0, slash + 1) : "";
  const name = slash >= 0 ? id.slice(slash + 1) : id;
  const available = Math.max(8, maxLength - author.length);
  return `${author}\u2026${name.slice(-(available - 1))}`;
}

// src/openrouter.ts
var requestTiers = {
  flex: "flex",
  priority: "priority",
  fast: "priority",
  turbo: "priority",
  highspeed: "priority",
  prime: "priority",
  ultrafast: "ultrafast",
  default: "default"
};
function requestServiceTier(tag, serviceTier) {
  const canonical = (serviceTier ?? "").trim().toLowerCase();
  if (canonical === "default" || canonical === "flex" || canonical === "priority" || canonical === "ultrafast") {
    return canonical;
  }
  const last = tag.split("/").filter(Boolean).at(-1)?.toLowerCase() ?? "";
  return requestTiers[last] ?? "default";
}

// src/providers.ts
var defaultProviderSort = { field: "name", direction: "asc" };
function providerLabel(provider) {
  return provider.variantLabel ? `${provider.name} \xB7 ${provider.variantLabel}` : provider.name;
}
function descendantEndpointTags(providers, tag) {
  const prefix = `${tag}/`;
  return [...new Set(providers.map((provider) => provider.slug).filter((slug) => slug.startsWith(prefix)))];
}
var providerSortFields = [
  "name",
  "input",
  "output",
  "cache",
  "latency",
  "throughput"
];
var sortFieldLabels = {
  name: "Provider name",
  input: "Input price",
  output: "Output price",
  cache: "Cache read",
  latency: "Latency",
  throughput: "Throughput"
};
function providerSortFieldLabel(field) {
  return sortFieldLabels[field];
}
function providerSortDirectionOptions(field) {
  if (field === "name") {
    return [{ value: "asc", label: "A\u2013Z" }, { value: "desc", label: "Z\u2013A" }];
  }
  return [{ value: "asc", label: "Lowest first" }, { value: "desc", label: "Highest first" }];
}
function numeric(value) {
  if (value === null || value === void 0) return void 0;
  const result = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value);
  return Number.isFinite(result) ? result : void 0;
}
var sortKeys = {
  input: "promptPrice",
  output: "completionPrice",
  cache: "cacheReadPrice",
  latency: "latency",
  throughput: "throughput"
};
function compareLabels(a, b) {
  return a.name.localeCompare(b.name) || (a.variantLabel ?? "").localeCompare(b.variantLabel ?? "");
}
function sortProviders(providers, sort = defaultProviderSort) {
  const result = [...providers];
  if (sort.field === "name") {
    const sign2 = sort.direction === "asc" ? 1 : -1;
    return result.sort((a, b) => sign2 * compareLabels(a, b));
  }
  const key = sortKeys[sort.field];
  const sign = sort.direction === "asc" ? 1 : -1;
  return result.sort((a, b) => {
    const left = numeric(a[key]);
    const right = numeric(b[key]);
    if (left === void 0 && right === void 0) return compareLabels(a, b);
    if (left === void 0) return 1;
    if (right === void 0) return -1;
    return (left - right) * sign || compareLabels(a, b);
  });
}
function priceExtremes(providers) {
  const result = { promptPrice: {}, completionPrice: {}, cacheReadPrice: {} };
  for (const key of Object.keys(result)) {
    const values = providers.map((provider) => numeric(provider[key])).filter((value) => value !== void 0);
    if (values.length === 0) continue;
    result[key] = { min: Math.min(...values), max: Math.max(...values) };
  }
  return result;
}
function priceExtreme(provider, key, extremes) {
  const value = numeric(provider[key]);
  const { min, max } = extremes[key];
  if (value === void 0 || min === void 0 || max === void 0 || min === max) return void 0;
  if (value === min) return "cheapest";
  if (value === max) return "most-expensive";
  return void 0;
}

// src/gui.ts
function message(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message);
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
function rpcMessage(response) {
  const body = response.json;
  if (body && typeof body === "object") {
    if (typeof body.message === "string" && body.message) return body.message;
    if (typeof body.error === "string" && body.error) return body.error;
  }
  return response.error || response.text || `Request failed (${response.status})`;
}
function rpcOutput(response) {
  const body = response.json;
  if (body && typeof body === "object" && "output" in body) return body.output;
  return body;
}
async function openRouterKey(Server) {
  try {
    const response = await Server.RequestAsync("GET", "/api/credential");
    if (!response.ok) return void 0;
    const body = response.json;
    const credentials = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
    return activeOpenRouterKey(credentials);
  } catch {
    return void 0;
  }
}
function currentModel(Composer) {
  const model = Composer.Model();
  if (!model) return { kind: "unknown", id: "" };
  return isOpenRouterModel(model.providerId, model.modelId) ? { kind: "openrouter", id: normalizeModelID(model.modelId) } : { kind: "other", id: `${model.providerId}/${model.modelId}` };
}
function modelKey(model) {
  return `${model.kind}:${model.id}`;
}
function shownModelID(state, model) {
  if (model.kind === "openrouter") return model.id;
  return model.kind === "unknown" ? state.fallbackModel ?? "" : "";
}
function createState() {
  return {
    key: "",
    fallbackModel: null,
    providers: [],
    selected: null,
    sort: defaultProviderSort,
    loading: false,
    saving: false,
    error: "",
    updatedAt: void 0,
    generation: 0
  };
}
function priceColor(provider, key, extremes) {
  const extreme = priceExtreme(provider, key, extremes);
  if (extreme === "cheapest") return "status-success";
  if (extreme === "most-expensive") return "status-danger";
  return "text-base";
}
var gui_default = import_plugin.default.defineWindow((ctx) => {
  const Composer = ctx.GetService("Composer");
  const Server = ctx.GetService("Server");
  const Toast = ctx.GetService("Toast");
  const changed = ctx.CreateSignal();
  const states = /* @__PURE__ */ new Map();
  const configured = Number(ctx.options.refreshIntervalMs ?? 6e4);
  const refreshIntervalMs = Number.isFinite(configured) ? Math.max(15e3, configured) : 6e4;
  function startLoad(state, model) {
    const generation = ++state.generation;
    state.loading = true;
    state.error = "";
    const request = model.kind === "openrouter" ? { modelID: model.id } : {};
    void (async () => {
      try {
        const apiKey = await openRouterKey(Server);
        const response = await Server.RpcAsync("opencode-openrouter-provider", "providers", {
          ...request,
          ...apiKey ? { apiKey } : {}
        });
        if (generation !== state.generation) return;
        if (!response.ok) throw new Error(rpcMessage(response));
        const value = rpcOutput(response);
        state.fallbackModel = model.kind === "unknown" ? value.modelID : null;
        state.providers = Array.isArray(value.providers) ? value.providers : [];
        state.selected = value.selected ?? null;
        state.updatedAt = Date.now();
      } catch (reason) {
        if (generation !== state.generation) return;
        state.error = message(reason);
      } finally {
        if (generation === state.generation) {
          state.loading = false;
          changed.Fire();
        }
      }
    })();
  }
  function syncModel(state, model) {
    const key = modelKey(model);
    if (state.key === key) return;
    state.key = key;
    state.fallbackModel = null;
    state.providers = [];
    state.selected = null;
    state.updatedAt = void 0;
    state.error = "";
    state.loading = false;
    state.generation++;
    if (model.kind !== "other") startLoad(state, model);
  }
  function refresh(state, model) {
    if (model.kind === "other" || state.loading || state.saving) return;
    startLoad(state, model);
    changed.Fire();
  }
  async function choose(state, model, provider) {
    const id = shownModelID(state, model);
    if (!id || state.saving) return;
    const key = state.key;
    state.saving = true;
    changed.Fire();
    try {
      if (provider) {
        const response = await Server.RpcAsync("opencode-openrouter-provider", "select", {
          modelID: id,
          provider: provider.slug,
          providerName: provider.name,
          match: "exact",
          serviceTier: requestServiceTier(provider.endpointTag, provider.serviceTier),
          ignoreTags: descendantEndpointTags(state.providers, provider.slug)
        });
        if (!response.ok) throw new Error(rpcMessage(response));
        if (state.key === key) state.selected = provider.slug;
        Toast.Success(
          `${providerLabel(provider)} selected`,
          `${shortModelID(id)} will use only this provider. Fallbacks are disabled.`
        );
      } else {
        const response = await Server.RpcAsync("opencode-openrouter-provider", "clear", { modelID: id });
        if (!response.ok) throw new Error(rpcMessage(response));
        if (state.key === key) state.selected = null;
        Toast.Info("Automatic routing restored", `${shortModelID(id)} will use OpenRouter's normal routing and fallbacks.`);
      }
    } catch (reason) {
      Toast.Error("Could not save provider selection", message(reason));
    } finally {
      state.saving = false;
      changed.Fire();
    }
  }
  function priceBlock(provider, key, title, color) {
    return import_ui.default.col({ key, gap: 1, minW: 0 }, [
      import_ui.default.text(title, { size: 10, color: "text-weak" }),
      import_ui.default.text(formatPrice(provider[key]), { size: 11, weight: "medium", color, tabular: true })
    ]);
  }
  function providerOption(view, state, model, provider, extremes) {
    const active = state.selected === provider.slug;
    const metrics = metricsLine(provider);
    return import_ui.default.option(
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
        onPress: view.Handler(() => void choose(state, model, provider))
      },
      [
        import_ui.default.row({ gap: 8, align: "center", wrap: true, minW: 0 }, [
          import_ui.default.text(active ? "\u25CF" : "\u25CB", { color: active ? "status-success" : "text-weak" }),
          import_ui.default.text(provider.name, { size: 12, weight: "semibold", wrap: true }),
          provider.variantLabel ? import_ui.default.badge({ text: provider.variantLabel, variant: "subtle" }) : null
        ]),
        import_ui.default.row({ gap: 14, wrap: true, minW: 0 }, [
          priceBlock(provider, "promptPrice", "Input /M", priceColor(provider, "promptPrice", extremes)),
          priceBlock(provider, "completionPrice", "Output /M", priceColor(provider, "completionPrice", extremes)),
          priceBlock(provider, "cacheReadPrice", "Cache read /M", priceColor(provider, "cacheReadPrice", extremes))
        ]),
        metrics !== "Metrics unavailable" ? import_ui.default.text(metrics, { size: 10, color: "text-weak" }) : null
      ]
    );
  }
  function renderPanel(view, props) {
    const stateKey = `${props.sessionId}:${props.directory}`;
    const stored = states.get(stateKey) ?? createState();
    states.set(stateKey, stored);
    const model = currentModel(Composer);
    const key = modelKey(model);
    if (stored.key !== key) syncModel(stored, model);
    const state = stored;
    const modelID = shownModelID(state, model);
    return view.Memo(
      "openrouter-provider",
      `${stateKey}|${key}|${changed.Version()}|${view.dark}|${modelID}|${props.width}`,
      () => {
        const positions = sortProviders(state.providers, state.sort);
        const extremes = priceExtremes(state.providers);
        const automaticSelected = state.selected === null;
        const fieldOptions = providerSortFields.map((field) => ({ value: field, label: providerSortFieldLabel(field) }));
        const directionOptions = providerSortDirectionOptions(state.sort.field).map((option) => ({
          value: option.value,
          label: option.label
        }));
        const content = [
          import_ui.default.row({ w: "full", gap: 8, align: "start", justify: "between" }, [
            import_ui.default.col({ gap: 3, minW: 0, grow: 1 }, [
              import_ui.default.text("Provider routing", { size: 13, weight: "semibold" }),
              import_ui.default.text(modelID ? shortModelID(modelID, 70) : "No OpenRouter model selected", { size: 11, color: "text-weak" })
            ]),
            import_ui.default.iconButton({
              icon: "refresh",
              label: "Refresh OpenRouter providers",
              size: "small",
              disabled: !modelID || state.loading || state.saving,
              onPress: view.Handler(() => refresh(state, model))
            })
          ])
        ];
        if (state.error) content.push(import_ui.default.text(state.error, { size: 12, color: "status-danger", role: "alert" }));
        if (!modelID) {
          content.push(
            import_ui.default.text("Select an OpenRouter model in the composer to compare and pin its upstream providers.", {
              size: 12,
              color: "text-weak"
            })
          );
        } else {
          content.push(
            import_ui.default.row({ w: "full", gap: 10, align: "center", justify: "between" }, [
              import_ui.default.text("Sort providers by", { size: 11, color: "text-weak" }),
              import_ui.default.select({
                key: "sort-field",
                w: "70%",
                value: state.sort.field,
                options: fieldOptions,
                onChange: view.Handler((event) => {
                  const field = event.value;
                  if (!field || !providerSortFields.includes(field)) return;
                  state.sort = { ...state.sort, field };
                  changed.Fire();
                })
              })
            ]),
            import_ui.default.row({ w: "full", gap: 10, align: "center", justify: "between" }, [
              import_ui.default.text("Order", { size: 11, color: "text-weak" }),
              import_ui.default.select({
                key: "sort-order",
                w: "70%",
                value: state.sort.direction,
                options: directionOptions,
                onChange: view.Handler((event) => {
                  const direction = event.value;
                  if (direction !== "asc" && direction !== "desc") return;
                  state.sort = { ...state.sort, direction };
                  changed.Fire();
                })
              })
            ]),
            import_ui.default.listbox({ w: "full", gap: 8 }, [
              import_ui.default.option(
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
                  onPress: view.Handler(() => void choose(state, model))
                },
                [
                  import_ui.default.row({ gap: 8, align: "center" }, [
                    import_ui.default.text(automaticSelected ? "\u25CF" : "\u25CB", { color: automaticSelected ? "status-success" : "text-weak" }),
                    import_ui.default.text("Automatic routing", { size: 12, weight: "semibold" })
                  ]),
                  import_ui.default.text("OpenRouter chooses the provider and permits fallbacks.", { size: 11, color: "text-weak" })
                ]
              ),
              ...positions.map((provider) => providerOption(view, state, model, provider, extremes))
            ])
          );
          if (state.loading && state.providers.length === 0) {
            content.push(
              import_ui.default.row({ gap: 8, align: "center" }, [
                import_ui.default.loader({ size: 14 }),
                import_ui.default.text("Loading live provider data\u2026", { size: 12, color: "text-weak" })
              ])
            );
          }
          if (!state.loading && !state.error && state.providers.length === 0) {
            content.push(import_ui.default.text("No providers were reported for this model.", { size: 12, color: "text-weak" }));
          }
          if (state.updatedAt && state.providers.length > 0) {
            content.push(
              import_ui.default.text(
                "Prices are USD per million tokens. Throughput, latency, and uptime are rolling 30-minute metrics when available.",
                { size: 10, color: "text-weak" }
              )
            );
          }
        }
        return import_ui.default.col(
          {
            w: "full",
            h: "full",
            pad: 12,
            gap: 12,
            fill: "bg-base",
            scrollY: true,
            role: "region",
            label: "OpenRouter provider selection"
          },
          content
        );
      }
    );
  }
  setInterval(() => {
    const model = currentModel(Composer);
    if (model.kind === "other") return;
    const key = modelKey(model);
    let refreshed = false;
    for (const state of states.values()) {
      if (state.key !== key || state.loading || state.saving) continue;
      startLoad(state, model);
      refreshed = true;
    }
    if (refreshed) changed.Fire();
  }, refreshIntervalMs);
  ctx.AddPanel({
    id: "providers",
    title: "OpenRouter",
    description: "Compare live prices and pin an upstream provider",
    icon: "providers",
    order: 50,
    wide: true,
    fallback: true,
    mobile: { title: "OpenRouter", order: 50, kind: "drawer", icon: "providers" },
    render: (view, props) => renderPanel(view, props)
  });
});
module.exports = module.exports.default;
