import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseStats, runStatsSelfCheck, statsFlush, statsRead, statsWrite } from "./stats.ts"

const store = new Map<string, string>()
const pending = () => JSON.parse([...store.values()][0] ?? "{}") as Record<string, number>

beforeEach(() => {
  store.clear()
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
  vi.stubGlobal("location", { hostname: "entorb.net" })
  vi.stubGlobal("navigator", { onLine: true })
})
afterEach(() => vi.unstubAllGlobals())

describe("stats", () => {
  it("passes its self-check", () => {
    expect(() => runStatsSelfCheck()).not.toThrow()
    expect(parseStats({ accesscounts: 7, accesscounts7: 2, firstaccess: "2023-11-03" })).toEqual({
      accesscounts: 7,
      accesscounts7: 2,
      firstaccess: "2023-11-03",
    })
  })

  it("reads the counter, null on failure", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ accesscounts: 5, accesscounts7: 1 }))
    expect((await statsRead("x"))?.accesscounts).toBe(5)
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }))
    expect(await statsRead("x")).toBeNull()
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("offline")))
    expect(await statsRead("x")).toBeNull()
  })

  it("does not write outside production", async () => {
    const fetch = vi.fn(async () => new Response(""))
    vi.stubGlobal("fetch", fetch)
    vi.stubGlobal("location", { hostname: "localhost" })
    await statsWrite("x")
    await statsFlush()
    expect(fetch).not.toHaveBeenCalled()
    expect(store.size).toBe(0)
  })

  it("caches offline writes per origin and sends them with the next write", async () => {
    const fetch = vi.fn(async () => Promise.reject(new TypeError("offline")))
    vi.stubGlobal("fetch", fetch)
    await statsWrite("a")
    await statsWrite("a")
    await statsWrite("b")
    expect(pending()).toEqual({ a: 2, b: 1 })

    vi.stubGlobal("navigator", { onLine: false })
    fetch.mockClear()
    await statsWrite("a")
    expect(fetch).not.toHaveBeenCalled()
    expect(pending()).toEqual({ a: 3, b: 1 })

    vi.stubGlobal("navigator", { onLine: true })
    const ok = vi.fn(async (_url: string) => new Response(""))
    vi.stubGlobal("fetch", ok)
    await statsWrite("a")
    expect(ok).toHaveBeenCalledTimes(5)
    expect(ok.mock.calls[0]?.[0]).toBe(
      "https://entorb.net/web-stats-json.php?origin=a&action=write",
    )
    expect(store.size).toBe(0)
  })

  it("flush stops at the first failure and keeps the rest", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("offline")))
    for (let i = 0; i < 3; i++) await statsWrite("a")
    let calls = 0
    vi.stubGlobal("fetch", async () =>
      ++calls > 1 ? new Response("", { status: 500 }) : new Response(""),
    )
    await statsFlush()
    expect(pending()).toEqual({ a: 2 })
  })
})
