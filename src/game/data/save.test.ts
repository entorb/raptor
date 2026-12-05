import { beforeEach, expect, it } from "vitest"
import { deletePilot, loadPilots, newPilotSave, pilotNameTaken, savePilot } from "./save.ts"

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage
})

it("keeps pilots unique by name, last saved first", () => {
  savePilot(newPilotSave("Ann"))
  savePilot(newPilotSave("Bob"))
  savePilot({ ...newPilotSave("ann"), score: 5 })
  expect(loadPilots().map((p) => [p.name, p.score])).toEqual([
    ["ann", 5],
    ["Bob", 0],
  ])
  expect(pilotNameTaken(" BOB ")).toBe(true)
  deletePilot("Bob")
  expect(pilotNameTaken("Bob")).toBe(false)
})

it("drops invalid entries (localStorage is untrusted)", () => {
  store.set("raptor.pilots.v1", JSON.stringify([newPilotSave("A"), { name: 1 }, null]))
  expect(loadPilots().map((p) => p.name)).toEqual(["A"])
  store.set("raptor.pilots.v1", "{}")
  expect(loadPilots()).toEqual([])
})

it("drops malformed stats and top-10 runs", () => {
  const top = [{ cr: 500, pct: 80 }, { cr: "x" }, { cr: 100, pct: "y" }]
  const stats = { b0: { n: 3, top }, b1: { n: "x", top: [] } }
  store.set("raptor.pilots.v1", JSON.stringify([{ ...newPilotSave("A"), stats }]))
  expect(loadPilots()[0]?.stats).toEqual({ b0: { n: 3, top: [{ cr: 500, pct: 80 }, { cr: 100 }] } })
})

it("keeps the co-op team size and the players' weapons, drops junk", () => {
  const four = { ...newPilotSave("Team", 1, 4), sweapon2: 3, sweapon3: 4, sweapon4: 5 }
  const three = { ...newPilotSave("Three", 1, 3), sweapon2: 3, sweapon3: "x", sweapon4: 5 }
  const legacy = { ...newPilotSave("Old"), coop: true, sweapon2: 3, sweapon3: 4 }
  const junk = { ...newPilotSave("B"), coop: "yes", players: 9, sweapon2: 3 }
  store.set("raptor.pilots.v1", JSON.stringify([four, three, legacy, junk]))
  const got = loadPilots().map((p) => [p.players, p.sweapon2, p.sweapon3, p.sweapon4, p.coop])
  expect(got).toEqual([
    [4, 3, 4, 5, undefined],
    [3, 3, undefined, undefined, undefined],
    // legacy 2P flag (before 4 players) -> players: 2
    [2, 3, undefined, undefined, undefined],
    [undefined, undefined, undefined, undefined, undefined],
  ])
})

it("stored weapons default to none and drop junk entries", () => {
  const ok = { ...newPilotSave("A"), stored: [{ type: 3, num: 5, inuse: false }, { type: "x" }] }
  store.set("raptor.pilots.v1", JSON.stringify([ok, newPilotSave("B")]))
  const [a, b] = loadPilots()
  expect(a?.stored).toEqual([{ type: 3, num: 5, inuse: false }])
  expect(b?.stored).toEqual([])
})

it("keeps the nest sector and its progress", () => {
  store.set("raptor.pilots.v1", JSON.stringify([{ ...newPilotSave("A"), sector: "nest", nest: 3 }]))
  expect(loadPilots()[0]).toMatchObject({ sector: "nest", nest: 3 })
})
