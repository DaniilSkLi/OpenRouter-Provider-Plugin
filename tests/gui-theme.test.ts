import assert from "node:assert/strict"
import { resolve } from "node:path"
import test from "node:test"
import { build } from "esbuild"
import type { ProviderInfo } from "../src/types.ts"

const compiled = await build({
  entryPoints: [resolve("src/gui.ts")],
  bundle: true,
  platform: "neutral",
  format: "cjs",
  target: "es2021",
  external: ["@opencode/*", "@rune/*"],
  write: false,
})

const code = compiled.outputFiles[0]?.text
assert.ok(code)

const providers: ProviderInfo[] = [
  {
    slug: "alpha",
    name: "Alpha",
    endpointTag: "alpha",
    variantCount: 1,
    promptPrice: "0.000001",
    completionPrice: "0.000002",
    cacheReadPrice: "0.0000001",
  },
  {
    slug: "beta",
    name: "Beta",
    endpointTag: "beta",
    variantCount: 1,
    promptPrice: "0.000003",
    completionPrice: "0.000006",
    cacheReadPrice: "0.0000003",
  },
]

test("Electron-free GUI panel renders providers, prices, selection, and sorting through host services", async () => {
  const previousSetInterval = globalThis.setInterval
  const previousClearInterval = globalThis.clearInterval
  let intervalCallback: (() => void) | undefined
  globalThis.setInterval = ((callback: () => void) => {
    intervalCallback = callback
    return 0 as unknown as ReturnType<typeof setInterval>
  }) as typeof setInterval
  globalThis.clearInterval = (() => {}) as typeof clearInterval

  try {
    const { createRequire } = await import("node:module")
    const require = createRequire(import.meta.url)

    const makeNode = (type: string) => (first: any, second?: any) => {
      if (type === "text") return { type, text: first, props: second ?? {}, children: [] }
      if (type === "loader" || type === "badge" || type === "iconButton" || type === "select") {
        return { type, props: first ?? {}, children: [] }
      }
      return { type, props: first ?? {}, children: (second ?? []).flat(Infinity).filter(Boolean) }
    }

    const ui = {
      col: makeNode("col"),
      row: makeNode("row"),
      text: makeNode("text"),
      badge: makeNode("badge"),
      iconButton: makeNode("iconButton"),
      select: makeNode("select"),
      listbox: makeNode("listbox"),
      option: makeNode("option"),
      loader: makeNode("loader"),
    }

    const compiledModule = { exports: {} as { default?: { setup: (ctx: unknown) => void } } }
    const localRequire = (id: string): unknown => {
      if (id === "@opencode/plugin") return { defineWindow: (setup: (ctx: unknown) => void) => ({ setup }) }
      if (id === "@opencode/ui") return ui
      return require(id)
    }
    new Function("require", "module", "exports", code)(localRequire, compiledModule, compiledModule.exports)
    const plugin = compiledModule.exports.default
    assert.ok(plugin)

    let panel: { render: (view: unknown, props: unknown) => any; title: string; wide: boolean } | undefined
    let version = 0
    const rpcCalls: Array<{ method: string; input: any }> = []
    const toasts: Array<{ kind: string; title: string; description?: string }> = []
    let selected: string | null = null
    let credentialRequests = 0
    let composerModel: { providerId: string; modelId: string; name: string } | null = {
      providerId: "openrouter",
      modelId: "deepseek/deepseek-v4.1-flash-1017",
      name: "DeepSeek",
    }

    const Server = {
      RequestAsync: async (method: string, path: string) => {
        assert.equal(method, "GET")
        assert.equal(path, "/api/credential")
        credentialRequests++
        return {
          ok: true,
          status: 200,
          json: {
            data: [{
              active: true,
              integrationID: "openrouter",
              value: { type: "key", key: "test-key" },
            }],
          },
          text: "",
        }
      },
      RpcAsync: async (rpcId: string, method: string, input: any) => {
        assert.equal(rpcId, "opencode-openrouter-provider")
        rpcCalls.push({ method, input })
        if (method === "providers") {
          return {
            ok: true,
            status: 200,
            json: { output: { modelID: input.modelID ?? "most-recent", providers, selected } },
            text: "",
          }
        }
        if (method === "select") {
          selected = input.provider
          return { ok: true, status: 200, json: { output: { selected } }, text: "" }
        }
        if (method === "clear") {
          selected = null
          return { ok: true, status: 200, json: { output: { selected: null } }, text: "" }
        }
        throw new Error(`Unexpected RPC method: ${method}`)
      },
    }

    const Composer = { Model: () => composerModel }
    const Toast = {
      Success: (title: string, description?: string) => toasts.push({ kind: "success", title, description }),
      Info: (title: string, description?: string) => toasts.push({ kind: "info", title, description }),
      Error: (title: string, description?: string) => toasts.push({ kind: "error", title, description }),
    }

    const ctx = {
      id: "openrouter-provider",
      options: { refreshIntervalMs: 60_000 },
      CreateSignal: () => ({
        Version: () => version,
        Fire: () => { version++ },
        Connect: () => ({ Connected: true, Disconnect: () => {} }),
        Once: () => ({ Connected: true, Disconnect: () => {} }),
        Wait: async () => undefined,
      }),
      GetService: (name: string) => {
        if (name === "Composer") return Composer
        if (name === "Server") return Server
        if (name === "Toast") return Toast
        throw new Error(`Unexpected service: ${name}`)
      },
      AddPanel: (spec: typeof panel) => {
        panel = spec
        return { Withdraw: () => {}, Refresh: () => {} }
      },
    }

    plugin.setup(ctx)
    assert.ok(panel)
    assert.equal(panel.title, "OpenRouter")
    assert.equal(panel.wide, true)
    assert.ok(intervalCallback)

    const view = {
      dark: false,
      reducedMotion: false,
      Memo: (_key: string, _version: unknown, build: () => any) => build(),
      Handler: (callback: (event: any) => any) => callback,
    }
    const props = {
      sessionId: "session-test",
      directory: "/tmp/project",
      active: true,
      placement: "side",
      width: 400,
      height: 600,
    }
    const settle = async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve()
      await new Promise((done) => setTimeout(done, 0))
    }
    const walk = (node: any, visit: (node: any) => void) => {
      if (!node) return
      visit(node)
      for (const child of node.children ?? []) walk(child, visit)
    }
    const findAll = (tree: any, predicate: (node: any) => boolean) => {
      const found: any[] = []
      walk(tree, (node) => {
        if (predicate(node)) found.push(node)
      })
      return found
    }
    const allText = (tree: any) => findAll(tree, (node) => node.type === "text").map((node) => node.text)
    const optionByText = (tree: any, text: string) =>
      findAll(tree, (node) => node.type === "option" && allText(node).includes(text))[0]

    // Initial render schedules the provider lookup through the host RPC.
    panel.render(view, props)
    await settle()
    const tree = panel.render(view, props)
    assert.equal(credentialRequests, 1)
    const providerCall = rpcCalls.find((call) => call.method === "providers")
    assert.ok(providerCall)
    assert.equal(providerCall.input.modelID, "deepseek/deepseek-v4.1-flash-1017")
    assert.equal(providerCall.input.apiKey, "test-key")

    assert.ok(allText(tree).includes("Provider routing"))
    assert.ok(allText(tree).includes("deepseek/deepseek-v4.1-flash-1017"))
    const automatic = optionByText(tree, "Automatic routing")
    assert.equal(automatic.props.selected, true)
    const options = findAll(tree, (node) => node.type === "option")
    assert.equal(options.length, 3)
    assert.equal(optionByText(tree, "Alpha").props.selected, false)
    assert.equal(optionByText(tree, "Beta").props.selected, false)

    const priceNodes = findAll(tree, (node) => node.type === "text" && /^\$\d/.test(String(node.text)))
    const priceColor = (text: string) => priceNodes.find((node) => node.text === text)?.props.color
    assert.equal(priceColor("$1.00"), "status-success")
    assert.equal(priceColor("$2.00"), "status-success")
    assert.equal(priceColor("$0.10"), "status-success")
    assert.equal(priceColor("$3.00"), "status-danger")
    assert.equal(priceColor("$6.00"), "status-danger")
    assert.equal(priceColor("$0.30"), "status-danger")

    const selectNodes = findAll(tree, (node) => node.type === "select")
    assert.equal(selectNodes.length, 2)
    assert.equal(selectNodes[0].props.value, "name")
    assert.deepEqual(selectNodes[0].props.options.map((option: any) => option.value), [
      "name",
      "input",
      "output",
      "cache",
      "latency",
      "throughput",
    ])
    assert.deepEqual(selectNodes[1].props.options.map((option: any) => option.label), ["A–Z", "Z–A"])

    // Selecting a provider calls the shared server RPC and updates the panel.
    optionByText(tree, "Alpha").props.onPress()
    await settle()
    const selectCall = [...rpcCalls].reverse().find((call) => call.method === "select")
    assert.ok(selectCall)
    assert.equal(selectCall.input.provider, "alpha")
    assert.equal(selectCall.input.providerName, "Alpha")
    assert.equal(selectCall.input.match, "exact")
    assert.deepEqual(selectCall.input.ignoreTags, [])
    let selectedTree = panel.render(view, props)
    assert.equal(optionByText(selectedTree, "Automatic routing").props.selected, false)
    assert.equal(optionByText(selectedTree, "Alpha").props.selected, true)
    assert.equal(toasts[0]?.kind, "success")
    assert.match(toasts[0]?.title ?? "", /Alpha selected/)

    // Restoring automatic routing clears the pin.
    optionByText(selectedTree, "Automatic routing").props.onPress()
    await settle()
    assert.ok(rpcCalls.some((call) => call.method === "clear"))
    selectedTree = panel.render(view, props)
    assert.equal(optionByText(selectedTree, "Automatic routing").props.selected, true)
    assert.equal(optionByText(selectedTree, "Alpha").props.selected, false)

    // Sorting changes field and direction through host selects.
    selectNodes[0].props.onChange({ value: "input" })
    let sortedTree = panel.render(view, props)
    let providerOptions = findAll(sortedTree, (node) => node.type === "option").slice(1)
    assert.deepEqual(providerOptions.map((node) => allText(node).find((text: string) => text === "Alpha" || text === "Beta")), ["Alpha", "Beta"])
    const orderSelect = findAll(sortedTree, (node) => node.type === "select")[1]
    assert.deepEqual(orderSelect.props.options.map((option: any) => option.label), ["Lowest first", "Highest first"])
    orderSelect.props.onChange({ value: "desc" })
    sortedTree = panel.render(view, props)
    providerOptions = findAll(sortedTree, (node) => node.type === "option").slice(1)
    assert.deepEqual(providerOptions.map((node) => allText(node).find((text: string) => text === "Alpha" || text === "Beta")), ["Beta", "Alpha"])

    // Without an OpenRouter model in the composer the panel shows guidance and does not fetch providers.
    composerModel = { providerId: "anthropic", modelId: "claude", name: "Claude" }
    const callsBeforeOther = rpcCalls.length
    const otherTree = panel.render(view, props)
    await settle()
    assert.ok(allText(otherTree).includes("No OpenRouter model selected"))
    assert.ok(allText(otherTree).includes("Select an OpenRouter model in the composer to compare and pin its upstream providers."))
    assert.equal(rpcCalls.length, callsBeforeOther)

    // On a new session the composer cannot name a model yet; the server falls back to the most recent one.
    composerModel = null
    panel.render(view, props)
    await settle()
    const fallbackTree = panel.render(view, props)
    const fallbackCall = [...rpcCalls].reverse().find((call) => call.method === "providers")
    assert.ok(fallbackCall)
    assert.equal(fallbackCall.input.modelID, undefined)
    assert.ok(allText(fallbackTree).includes("most-recent"))
    assert.ok(optionByText(fallbackTree, "Automatic routing"))
  } finally {
    globalThis.setInterval = previousSetInterval
    globalThis.clearInterval = previousClearInterval
  }
})