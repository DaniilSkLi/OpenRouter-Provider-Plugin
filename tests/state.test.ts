import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import {
  clearProvider,
  getMatchMode,
  getRoutingSettings,
  getSelection,
  mostRecentOpenRouterModel,
  readState,
  rememberSessionModel,
  selectProvider,
  setMatchMode,
  setRoutingSettings,
} from "../src/state.ts"

test("persists per-model selections and remembers session models", () => {
  const directory = mkdtempSync(join(process.cwd(), ".test-tmp-"))
  const path = join(directory, "state.json")
  try {
    selectProvider("openrouter/openai/gpt-5:nitro", "openai", "OpenAI", { match: "prefix" }, path)
    assert.equal(getSelection("openai/gpt-5", path)?.provider, "openai")
    assert.equal(getSelection("openai/gpt-5", path)?.match, "prefix")
    rememberSessionModel("session-1", "openrouter", "openai/gpt-5", path)
    assert.equal(readState(path).sessions["session-1"].modelID, "openai/gpt-5")
    clearProvider("openai/gpt-5", path)
    assert.equal(getSelection("openai/gpt-5", path), undefined)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("persists exact selection details and automatic routing settings", () => {
  const directory = mkdtempSync(join(process.cwd(), ".test-tmp-"))
  const path = join(directory, "state.json")
  try {
    const selection = selectProvider(
      "fireworks/model:free:nitro",
      "fireworks",
      "Fireworks",
      { match: "exact", serviceTier: "default", ignoreTags: ["fireworks/us", "other/ignored"] },
      path,
    )
    assert.equal(selection.modelID, "fireworks/model:free")
    assert.equal(selection.serviceTier, "default")
    assert.deepEqual(selection.ignoreTags, ["fireworks/us"])

    setRoutingSettings("fireworks/model:free", { serviceTier: "flex", variant: "nitro" }, path)
    assert.deepEqual(getRoutingSettings("fireworks/model:free:nitro", path), { serviceTier: "flex", variant: "nitro" })
    setRoutingSettings("fireworks/model:free", { serviceTier: null }, path)
    assert.deepEqual(getRoutingSettings("fireworks/model:free", path), { variant: "nitro" })
    setRoutingSettings("fireworks/model:free", { variant: null }, path)
    assert.equal(getRoutingSettings("fireworks/model:free", path).serviceTier, undefined)
    assert.equal(readState(path).routing["fireworks/model:free"], undefined)

    assert.equal(getMatchMode("fireworks/model:free", path), "exact")
    setMatchMode("fireworks/model:free", "prefix", path)
    assert.equal(getMatchMode("fireworks/model:free:nitro", path), "prefix")
    setMatchMode("fireworks/model:free", "exact", path)
    assert.equal(getMatchMode("fireworks/model:free", path), "exact")
    assert.equal(readState(path).matches["fireworks/model:free"], undefined)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("returns empty state for malformed JSON", () => {
  const directory = mkdtempSync(join(process.cwd(), ".test-tmp-"))
  const path = join(directory, "missing.json")
  try {
    assert.deepEqual(readState(path), { version: 1, selections: {}, sessions: {}, routing: {}, matches: {} })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("falls back to the most recently used OpenRouter model", () => {
  const directory = mkdtempSync(join(process.cwd(), ".test-tmp-"))
  const path = join(directory, "state.json")
  const realNow = Date.now
  let now = 1_000_000
  Date.now = () => (now += 1000)
  try {
    assert.equal(mostRecentOpenRouterModel(path), undefined)

    rememberSessionModel("session-1", "openrouter", "openai/gpt-5", path)
    rememberSessionModel("session-2", "anthropic", "claude-sonnet-4-5", path)
    assert.equal(mostRecentOpenRouterModel(path), "openai/gpt-5")

    // A newer OpenRouter session wins; non-OpenRouter sessions never do.
    rememberSessionModel("session-3", "openrouter", "google/gemini-3-pro", path)
    rememberSessionModel("session-4", "anthropic", "claude-opus-4-6", path)
    assert.equal(mostRecentOpenRouterModel(path), "google/gemini-3-pro")
  } finally {
    Date.now = realNow
    rmSync(directory, { recursive: true, force: true })
  }
})
