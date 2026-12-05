import { expect, it } from "vitest"
import { afterWave, loadout, pilotSectors, runCampaignSelfCheck } from "./campaign.ts"
import { isPilotSave, newPilotSave } from "./data/save.ts"
import { DIFF_TRAIN, Obj } from "./sim/consts.ts"

it("campaign self-check", () => {
  expect(() => runCampaignSelfCheck()).not.toThrow()
})

it("rejects malformed saves (localStorage is untrusted)", () => {
  expect(isPilotSave(newPilotSave("P"))).toBe(true)
  expect(isPilotSave(null)).toBe(false)
  expect(isPilotSave({ name: "x", score: "1", wave: 0, diff: 2, objs: [] })).toBe(false)
  expect(isPilotSave({ ...newPilotSave("P"), objs: [{ type: "a", num: 1 }] })).toBe(false)
})

it("BabyGunner: training only, starts with the minigun and never loses it", () => {
  const baby = { ...newPilotSave("B", DIFF_TRAIN), train: 4 }
  expect(pilotSectors(baby)).toEqual(["train"])
  expect(afterWave(baby, "complete", "train").pilot.sector).toBe("train")
  const { plr, inv } = loadout(baby)
  expect(plr.sweapon).toBe(Obj.MINI_GUN)
  expect(inv.loseObj()).toBe(false)
  expect(inv.isEquip(Obj.MINI_GUN)).toBe(true)
})
