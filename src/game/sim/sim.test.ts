import { describe, expect, it } from "vitest"
import { ENEMY_LIB, MAPS, TILE_CELLS } from "../data/ep1.ts"
import { BEGINNER_MAP } from "../data/s1_training.ts"
import {
  DIFF_NORMAL,
  DIFF_TRAIN,
  END_FLYOFF,
  MAP_SIZE,
  Obj,
  PLAYERINITX,
  PLAYERWIDTH,
} from "./consts.ts"
import { bossDistance, markHit, type Ship } from "./enemy.ts"
import { initMobj, moveEobj, moveSobj, newMove } from "./move.ts"
import { Buy, Inventory, MAX_OBJS, newPilotObjs } from "./objects.ts"
import { Rng } from "./rng.ts"
import { CHARGE_SHIELD, NO_INPUT, type PlayerState, World } from "./world.ts"

describe("MOVEOBJ", () => {
  it("MoveEobj stops exactly on the target and returns leftover speed", () => {
    const m = newMove(0, 0, 7, 3)
    initMobj(m)
    let left = 0
    for (let i = 0; i < 10 && !m.done; i++) left = moveEobj(m, 3)
    expect(m.done).toBe(true)
    expect([m.x, m.y]).toEqual([7, 3])
    expect(left).toBeGreaterThanOrEqual(0)
  })
  it("MoveSobj keeps flying past the target", () => {
    const m = newMove(0, 0, 0, 10)
    initMobj(m)
    moveSobj(m, 15)
    expect(m.y).toBe(15)
    expect(m.done).toBe(true)
  })
})

describe("Rng (Watcom rand)", () => {
  it("is deterministic per seed and 15-bit", () => {
    const a = new Rng(2048)
    const b = new Rng(2048)
    const seq = Array.from({ length: 8 }, () => a.rand())
    expect(seq).toEqual(Array.from({ length: 8 }, () => b.rand()))
    expect(seq.every((v) => v >= 0 && v < 32_768)).toBe(true)
    expect(new Rng(1).rand()).toBe(16_838) // (1103515245 + 12345) >> 16 & 0x7fff
  })
})

describe("Inventory (OBJECTS.C)", () => {
  const fresh = () => {
    const plr = { score: 0, sweapon: -1 }
    const inv = new Inventory(plr)
    newPilotObjs(inv)
    return { plr, inv }
  }
  it("new pilot: blasters, 75% shield, $10000", () => {
    const { plr, inv } = fresh()
    expect(inv.isEquip(Obj.FORWARD_GUNS)).toBe(true)
    expect(inv.getAmt(Obj.ENERGY)).toBe(75)
    expect(plr.score).toBe(10_000)
  })
  it("full() matches buy SHIPFULL (shop greys out maxed items)", () => {
    const { plr, inv } = fresh()
    plr.score = 99_999_999
    for (const t of [Obj.ENERGY, Obj.MEGA_BOMB, Obj.SUPER_SHIELD, Obj.DETECT, Obj.RADAR]) {
      while (!inv.full(t)) expect(inv.buy(t)).toBe(Buy.GOTIT)
      expect(inv.buy(t)).toBe(Buy.SHIPFULL)
    }
  })
  it("boss radar (web): buyable, sold for real", () => {
    const { plr, inv } = fresh()
    plr.score = 25_000
    expect(inv.buyList()).toContain(Obj.RADAR)
    expect(inv.buy(Obj.RADAR)).toBe(Buy.GOTIT)
    expect(inv.isEquip(Obj.RADAR)).toBe(true)
    inv.sell(Obj.RADAR)
    expect(inv.isEquip(Obj.RADAR)).toBe(false)
    expect(plr.score).toBe(12_500)
  })
  it("buy/sell energy, resale is half price", () => {
    const { plr, inv } = fresh()
    expect(inv.buy(Obj.ENERGY)).toBe(Buy.GOTIT)
    expect(inv.getAmt(Obj.ENERGY)).toBe(100)
    expect(plr.score).toBe(0)
    expect(inv.buy(Obj.ENERGY)).toBe(Buy.NOMONEY)
    plr.score = 99_999
    expect(inv.buy(Obj.ENERGY)).toBe(Buy.SHIPFULL)
    inv.sell(Obj.ENERGY)
    expect(inv.getAmt(Obj.ENERGY)).toBe(75)
    expect(plr.score).toBe(99_999 + 5000)
    inv.sell(Obj.ENERGY)
    inv.sell(Obj.ENERGY)
    expect(inv.getAmt(Obj.ENERGY)).toBe(25)
    expect(inv.canSell(Obj.ENERGY)).toBe(false) // never below 25%
  })
  it("special weapons cycle and the first one becomes active", () => {
    const { plr, inv } = fresh()
    plr.score = 10_000_000
    inv.buy(Obj.AIR_MISSLE)
    expect(plr.sweapon).toBe(Obj.AIR_MISSLE)
    inv.buy(Obj.DUMB_MISSLE)
    inv.getNext()
    expect(plr.sweapon).toBe(Obj.DUMB_MISSLE)
    inv.getNext()
    expect(plr.sweapon).toBe(Obj.AIR_MISSLE)
    inv.loseObj()
    expect(inv.isEquip(Obj.AIR_MISSLE)).toBe(false)
    expect(plr.sweapon).toBe(Obj.DUMB_MISSLE)
    for (let i = 0; i < 20; i++) inv.loseObj()
    expect(inv.isEquip(Obj.FORWARD_GUNS)).toBe(true) // shield hits never take the blasters
  })
  it("storage takes a special weapon off the cycle and brings it back (web)", () => {
    const { plr, inv } = fresh()
    plr.score = 10_000_000
    inv.buy(Obj.DUMB_MISSLE)
    inv.buy(Obj.MINI_GUN)
    expect(plr.sweapon).toBe(Obj.DUMB_MISSLE)
    expect(inv.store(Obj.FORWARD_GUNS)).toBe(false) // not a special weapon
    expect(inv.store(Obj.DUMB_MISSLE)).toBe(true)
    expect(inv.isEquip(Obj.DUMB_MISSLE)).toBe(false)
    expect(plr.sweapon).toBe(Obj.MINI_GUN)
    expect(inv.storageList()).toEqual({ board: [Obj.MINI_GUN], stored: [Obj.DUMB_MISSLE] })
    expect(inv.retrieve(Obj.DUMB_MISSLE)).toBe(true)
    expect(inv.isEquip(Obj.DUMB_MISSLE)).toBe(true)
    expect(inv.stored).toHaveLength(0)
  })
  it("retrieve fails while the ship is full", () => {
    const { plr, inv } = fresh()
    plr.score = 10_000_000
    inv.buy(Obj.DUMB_MISSLE)
    inv.store(Obj.DUMB_MISSLE)
    while (inv.objs.length < MAX_OBJS) inv.buy(Obj.PLASMA_GUNS)
    expect(inv.retrieve(Obj.DUMB_MISSLE)).toBe(false)
    expect(inv.stored).toHaveLength(1)
  })
  it("extra copies of a weapon are spares that replace a lost one (OBJS_Add/OBJS_Del)", () => {
    const { plr, inv } = fresh()
    plr.score = 10_000_000
    expect(inv.buy(Obj.PLASMA_GUNS)).toBe(Buy.GOTIT)
    expect(inv.buy(Obj.PLASMA_GUNS)).toBe(Buy.GOTIT)
    expect(inv.getTotal(Obj.PLASMA_GUNS)).toBe(2)
    inv.del(Obj.PLASMA_GUNS)
    expect(inv.isEquip(Obj.PLASMA_GUNS)).toBe(true)
    expect(inv.getTotal(Obj.PLASMA_GUNS)).toBe(1)
    expect(inv.canBuy(Obj.FORWARD_GUNS)).toBe(false) // only while none is equipped
    expect(inv.canSell(Obj.FORWARD_GUNS)).toBe(false) // web: never sold
    for (let i = 0; i < 5; i++) inv.buy(Obj.SUPER_SHIELD)
    expect(inv.buy(Obj.SUPER_SHIELD)).toBe(Buy.SHIPFULL) // at most 5 phase shields
  })
  it("nova bombs stack to 5 and are used up", () => {
    const { plr, inv } = fresh()
    plr.score = 10_000_000
    for (let i = 0; i < 6; i++) inv.buy(Obj.MEGA_BOMB)
    expect(inv.getAmt(Obj.MEGA_BOMB)).toBe(5)
    inv.use(Obj.MEGA_BOMB, () => true)
    expect(inv.getAmt(Obj.MEGA_BOMB)).toBe(4)
  })
})

describe("episode 1 data", () => {
  it("maps are complete and spawn groups are ordered by row (ENEMY_Think relies on it)", () => {
    expect(MAPS).toHaveLength(9)
    for (const m of MAPS) {
      expect(m.flats).toHaveLength(MAP_SIZE)
      // a group starts after a spawn whose link is -1 or 1; group heads must not go back down
      let lastHead = Number.POSITIVE_INFINITY
      for (let i = 0; i < m.spawns.length; i++) {
        const prev = m.spawns[i - 1]
        if (i > 0 && prev && prev[0] !== -1 && prev[0] !== 1) continue
        const y = (m.spawns[i] as number[])[3] as number
        expect(y).toBeLessThanOrEqual(lastHead)
        lastHead = y
      }
      for (const s of m.spawns) expect(ENEMY_LIB[s[1] as number]).toBeDefined()
    }
  })
  it("enemy records are within the DOS array limits", () => {
    for (const e of ENEMY_LIB) {
      expect(e.numflight).toBeLessThanOrEqual(30)
      expect(e.numguns).toBeLessThanOrEqual(24)
    }
  })
  it("every tile has 16 material cells", () => {
    expect(TILE_CELLS.every((c) => /^[0-3]{16}$/u.test(c))).toBe(true)
  })
})

describe("training beginner wave (web)", () => {
  const easy = (spawns: number[][]) => spawns.filter((s) => s[5] === 3)
  it("is short, sparse, shield-only, boss last", () => {
    const sp = BEGINNER_MAP.spawns
    const rows = sp.map((s) => s[3] ?? 0)
    expect(rows).toEqual([...rows].sort((a, b) => b - a))
    expect(ENEMY_LIB[sp[sp.length - 1]?.[1] ?? 0]?.bossflag).toBe(1)
    const bonus = new Set(sp.map((s) => ENEMY_LIB[s[1] ?? 0]?.bonus).filter((b) => b !== -1))
    expect([...bonus]).toEqual([Obj.ENERGY])
    expect(sp.length).toBeLessThan(easy(MAPS[0]?.spawns ?? []).length / 3)
  })
  it("spawns a weaker boss", () => {
    const plr = { score: 0, sweapon: -1 }
    const inv = new Inventory(plr)
    newPilotObjs(inv)
    const w = new World(0, plr, inv, DIFF_TRAIN, BEGINNER_MAP)
    w.god = true
    let boss: Ship | undefined
    let last = Number.POSITIVE_INFINITY
    for (let f = 0; f < 5000 && !boss && w.step(NO_INPUT); f++) {
      boss = w.enemies.ships.find((s) => s.lib.bossflag)
      // boss radar counts down until the boss spawns
      const d = bossDistance(w)
      if (!boss) expect(d).toBeLessThanOrEqual(last)
      last = d
    }
    expect(boss?.hits).toBe(75)
    expect(bossDistance(w)).toBe(-1)
  })
})

describe("shield recharge (web: firing pauses, not resets)", () => {
  it("recharges between short bursts", () => {
    const plr = { score: 0, sweapon: -1 }
    const inv = new Inventory(plr)
    newPilotObjs(inv)
    const w = new World(0, plr, inv, DIFF_NORMAL)
    w.god = true
    const fire = { ...NO_INPUT, fire: true }
    // burst every 10 frames: DOS never recharged this way
    for (let f = 0; f < CHARGE_SHIELD * 3; f++) w.step(f % 10 === 0 ? fire : NO_INPUT)
    expect(inv.getAmt(Obj.ENERGY)).toBeGreaterThan(75)
  })
})

describe("co-op (web)", () => {
  const coop = (players = 2) => {
    const plr: PlayerState = { score: 0, sweapon: -1 }
    const inv = new Inventory(plr)
    newPilotObjs(inv)
    plr.score = 99_999_999
    for (const t of [Obj.AIR_MISSLE, Obj.DUMB_MISSLE]) inv.buy(t)
    const w = new World(0, plr, inv, DIFF_NORMAL, MAPS[0], players)
    return { plr, inv, w }
  }
  const [p1, p2] = [0, 1]
  const fire = { ...NO_INPUT, fire: true }

  it("flies two ships with their own fire cooldown", () => {
    const { w } = coop()
    expect(w.ships).toHaveLength(2)
    w.step([fire, fire])
    const owners = new Set(w.shots.map((s) => w.ships.indexOf(s.owner)))
    expect([...owners].sort((a, b) => a - b)).toEqual([p1, p2])
  })

  it("starts 4 ships in lanes, left to right P2, P1, P3, P4 (1P at the DOS start, 2P keeps ±40)", () => {
    const xs = (n: number) => coop(n).w.ships.map((s) => s.x - PLAYERINITX)
    expect(xs(1)).toEqual([0])
    expect(xs(2)).toEqual([40, -40])
    expect(xs(4)).toEqual([-40, -120, 40, 120])
  })

  it("gives players 3, 4 their own special slots; a sold weapon moves every slot", () => {
    const { plr, inv, w } = coop(4)
    expect([plr.sweapon, plr.sweapon2, plr.sweapon3, plr.sweapon4]).toEqual(
      Array(4).fill(Obj.AIR_MISSLE),
    )
    w.step([NO_INPUT, NO_INPUT, NO_INPUT, { ...NO_INPUT, cycle: true }])
    expect(plr.sweapon4).toBe(Obj.DUMB_MISSLE)
    inv.sell(Obj.DUMB_MISSLE)
    expect(plr.sweapon4).toBe(Obj.AIR_MISSLE)
  })

  it("picks specials per player; a used-up weapon moves both slots", () => {
    const { plr, inv, w } = coop()
    expect([plr.sweapon, plr.sweapon2]).toEqual([Obj.AIR_MISSLE, Obj.AIR_MISSLE])
    w.step([NO_INPUT, { ...NO_INPUT, cycle: true }])
    expect([plr.sweapon, plr.sweapon2]).toEqual([Obj.AIR_MISSLE, Obj.DUMB_MISSLE])
    inv.sell(Obj.DUMB_MISSLE)
    expect(plr.sweapon2).toBe(Obj.AIR_MISSLE)
  })

  it("aims at the nearest ship and hurts the shared shield from either ship", () => {
    const { inv, w } = coop()
    const [a, b] = w.ships
    expect(w.nearestShip(0, 160)).toBe(b)
    expect(w.nearestShip(319, 160)).toBe(a)
    const before = inv.getAmt(Obj.ENERGY)
    w.hitShip(b as NonNullable<typeof b>, 5)
    expect(inv.getAmt(Obj.ENERGY)).toBe(before - 3) // 2P: damage * 2/3
    expect(w.cur).toBe(b)
  })

  it("credits kills, buildings and damage to the ship that caused them (mission report)", () => {
    const { plr, w } = coop()
    const [a, b] = w.ships as [NonNullable<(typeof w.ships)[0]>, NonNullable<(typeof w.ships)[1]>]
    w.hitShip(a, 6)
    expect([a.stats.damage, b.stats.damage]).toEqual([4, 0])
    w.god = true
    const start = plr.score
    for (let f = 0; f < 3000; f++) w.step([NO_INPUT, fire])
    expect(b.stats.kills).toBeGreaterThan(0)
    expect(a.stats.kills + b.stats.kills).toBe(w.enemies.killed)
    expect(a.stats.buildings + b.stats.buildings).toBe(w.tiles.destroyed)
    expect(a.stats.credits + b.stats.credits).toBe(plr.score - start)
  })

  it("splits a boss's money evenly between the players", () => {
    const plr: PlayerState = { score: 0, sweapon: -1 }
    const inv = new Inventory(plr)
    newPilotObjs(inv)
    const w = new World(0, plr, inv, DIFF_TRAIN, BEGINNER_MAP, 2)
    w.god = true
    let boss: Ship | undefined
    for (let f = 0; f < 5000 && !boss && w.step([NO_INPUT, NO_INPUT]); f++)
      boss = w.enemies.ships.find((s) => s.lib.bossflag)
    if (!boss) throw new Error("no boss")
    const [a, b] = w.ships as [NonNullable<(typeof w.ships)[0]>, NonNullable<(typeof w.ships)[1]>]
    const before = [a.stats.credits, b.stats.credits]
    boss.hits = 0
    boss.hitBy = b
    w.step([NO_INPUT, NO_INPUT])
    const half = boss.lib.money >> 1
    expect(boss.lib.money).toBeGreaterThan(0)
    expect(a.stats.credits - (before[0] ?? 0)).toBe(half)
    expect(b.stats.credits - (before[1] ?? 0)).toBe(boss.lib.money - half)
  })

  it("splits an enemy's money evenly between every ship that damaged it", () => {
    const { w } = coop()
    w.god = true
    let s: Ship | undefined
    for (let f = 0; f < 5000 && !s && w.step([NO_INPUT, NO_INPUT]); f++)
      s = w.enemies.ships.find((e) => !e.lib.bossflag && e.lib.money > 1)
    if (!s) throw new Error("no enemy")
    const [a, b] = w.ships as [NonNullable<(typeof w.ships)[0]>, NonNullable<(typeof w.ships)[1]>]
    const before = [a.stats.credits, b.stats.credits]
    markHit(s, a)
    markHit(s, b)
    s.hits = 0
    w.step([NO_INPUT, NO_INPUT])
    const half = s.lib.money >> 1
    expect(a.stats.credits - (before[0] ?? 0)).toBe(half)
    expect(b.stats.credits - (before[1] ?? 0)).toBe(s.lib.money - half)
    expect(b.stats.kills).toBe(1)
  })

  it.each([2, 4])("flies off in separate lanes after the wave (%i players)", (n) => {
    const { w } = coop(n)
    w.god = true
    for (const s of w.ships) s.x = 150
    w.startendwave = END_FLYOFF + 1
    for (let f = 0; f < 30; f++) w.step(Array(n).fill(NO_INPUT))
    const xs = w.ships.map((s) => s.x).sort((a, b) => a - b)
    for (const [i, x] of xs.slice(1).entries())
      expect(x - (xs[i] ?? 0)).toBeGreaterThanOrEqual(PLAYERWIDTH)
  })

  it("scales co-op shield damage by 2/(n+1), small hits add up", () => {
    const loss = (players: number, hits: number[]) => {
      const plr = { score: 0, sweapon: -1 }
      const inv = new Inventory(plr)
      newPilotObjs(inv)
      const w = new World(0, plr, inv, DIFF_NORMAL, MAPS[0], players)
      const before = w.shield
      for (const h of hits) w.hitShip(w.ships[0] as NonNullable<(typeof w.ships)[0]>, h)
      return before - w.shield
    }
    expect(loss(1, [16])).toBe(16)
    expect(loss(2, [16])).toBe(10)
    expect(loss(3, [16])).toBe(8)
    expect(loss(4, [16])).toBe(6)
    expect(loss(4, [1, 1, 1, 1, 1, 1, 1, 1])).toBe(3)
  })

  it("gives enemies +50% hits in 2P/3P, double in 4P", () => {
    const run = (players: number) => {
      const plr = { score: 0, sweapon: -1 }
      const inv = new Inventory(plr)
      newPilotObjs(inv)
      const w = new World(0, plr, inv, DIFF_NORMAL, MAPS[0], players)
      w.god = true
      for (let f = 0; f < 3000 && !w.enemies.ships.length; f++) w.step(NO_INPUT)
      const s = w.enemies.ships[0]
      return { hits: s?.hits ?? 0, lib: s?.lib.hits ?? 0 }
    }
    const { hits: hits1, lib: lib1 } = run(1)
    expect(hits1).toBe(lib1)
    expect(lib1).toBeGreaterThan(0)
    expect(run(2).hits).toBe(Math.trunc((lib1 * 30) / 20))
    expect(run(3).hits).toBe(Math.trunc((lib1 * 30) / 20))
    expect(run(4).hits).toBe(Math.trunc((lib1 * 40) / 20))
  })
})
