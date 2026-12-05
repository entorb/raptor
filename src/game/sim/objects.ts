// Port of dosraptor/SOURCE/OBJECTS.C: player inventory, shop rules, shield energy.

import { EMPTY, type Fx, MAX_SHIELD, Obj, type ObjType } from "./consts.ts"

export interface ObjLib {
  name: string
  cost: number
  start_cnt: number
  max_cnt: number
  /** true when OBJS_Use fires it through SHOTS_PlayerShoot (actf) */
  shoot: boolean
  forever: boolean
  onlyflag: boolean
  loseit: boolean
  specialw: boolean
  moneyflag: boolean
  /** available in the shareware episode (game1flag) */
  game1flag: boolean
  fx: Fx | null
}

function defLib(
  name: string,
  cost: number,
  o: Partial<ObjLib> & Pick<ObjLib, "forever" | "loseit" | "specialw">,
): ObjLib {
  return {
    name,
    cost,
    start_cnt: 1,
    max_cnt: 1,
    shoot: true,
    onlyflag: false,
    moneyflag: false,
    game1flag: true,
    fx: null,
    ...o,
  }
}

const money = (name: string, cost: number, game1flag = true): ObjLib =>
  defLib(name, cost, {
    start_cnt: cost,
    max_cnt: cost,
    shoot: false,
    forever: false,
    loseit: true,
    specialw: false,
    moneyflag: true,
    game1flag,
  })

/** OBJS_Init obj_lib, indexed by Obj. Names are the web shop labels (space re-theme). */
export const OBJ_LIB: ObjLib[] = [
  defLib("Twin Blasters", 12_000, { forever: true, loseit: false, specialw: false, fx: "GUN" }),
  defLib("Plasma Cannon", 78_800, { forever: true, loseit: true, specialw: false, fx: "GUN" }),
  defLib("Micro Missiles", 175_600, { forever: true, loseit: true, specialw: false, fx: "GUN" }),
  defLib("Dumb-Fire Missiles", 145_200, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "MISSLE",
  }),
  defLib("Auto-Track Minigun", 250_650, { forever: true, loseit: true, specialw: true, fx: "GUN" }),
  defLib("Laser Turret", 512_850, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "LASER",
    game1flag: false,
  }),
  defLib("Missile Pods", 204_950, { forever: true, loseit: true, specialw: true, fx: "GUN" }),
  defLib("Air-to-Air Missiles", 63_500, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "MISSLE",
  }),
  defLib("Surface Missiles", 110_000, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "MISSLE",
  }),
  defLib("Hull Buster Bomb", 98_200, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "MISSLE",
    game1flag: false,
  }),
  defLib("Energy Siphon", 300_750, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "GUN",
    game1flag: false,
  }),
  defLib("Nova Bomb", 32_250, {
    max_cnt: 5,
    forever: false,
    onlyflag: true,
    loseit: true,
    specialw: false,
    fx: "GUN",
  }),
  defLib("Pulse Cannon", 725_000, { forever: true, loseit: true, specialw: true, fx: "GUN" }),
  defLib("Twin Lasers", 1_750_000, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "LASER",
    game1flag: false,
  }),
  defLib("Death Ray", 950_000, {
    forever: true,
    loseit: true,
    specialw: true,
    fx: "LASER",
    game1flag: false,
  }),
  defLib("Phase Shield", 78_500, {
    start_cnt: MAX_SHIELD,
    max_cnt: MAX_SHIELD,
    shoot: false,
    forever: false,
    loseit: false,
    specialw: false,
  }),
  defLib("Shield Energy", 400, {
    start_cnt: MAX_SHIELD / 4,
    max_cnt: MAX_SHIELD,
    shoot: false,
    forever: true,
    onlyflag: true,
    loseit: false,
    specialw: false,
  }),
  defLib("Damage Scanner", 10_000, {
    shoot: false,
    forever: false,
    onlyflag: true,
    loseit: false,
    specialw: false,
  }),
  money("Credit Cache 1", 93_800),
  money("Credit Cache 2", 76_000),
  money("Credit Cache 3", 55_700),
  money("Credit Cache 4", 35_200),
  money("Credit Cache 5", 122_500),
  money("Energy Crystal", 50),
  // web addition: distance to the boss (HUD bar until it shows up)
  defLib("Boss Radar", 25_000, {
    shoot: false,
    forever: false,
    onlyflag: true,
    loseit: false,
    specialw: false,
  }),
]

/**
 * Special weapons in shop order (by price). Web change to RAP.C Do_Game: the shop rows, HUD
 * strip, number-key picks (`gameInput.ts SPECIAL_KEYS`) and the cycle (Shift/Alt) keys all walk
 * this same order instead of the DOS object order.
 */
export const WEAPON_ORDER: ObjType[] = OBJ_LIB.map((_, t) => t as ObjType)
  .filter((t) => OBJ_LIB[t]?.specialw)
  .sort((a, b) => (OBJ_LIB[a]?.cost ?? 0) - (OBJ_LIB[b]?.cost ?? 0))

export interface InvObj {
  type: ObjType
  num: number
  inuse: boolean
}

/** OBJECTS.H BUYSTUFF */
export const Buy = { GOTIT: 0, NOMONEY: 1, SHIPFULL: 2, ERROR: 3 } as const
export type Buy = (typeof Buy)[keyof typeof Buy]

/** Which player field holds a ship's special weapon (web: `sweapon<n>` = co-op player n). */
export type SpecialSlot = "sweapon" | "sweapon2" | "sweapon3" | "sweapon4"
/** slot per player (index = player - 1); its length is the co-op maximum */
export const SLOTS: readonly SpecialSlot[] = ["sweapon", "sweapon2", "sweapon3", "sweapon4"]

/** Score + special weapon per player (web: co-op players 2..4 only once set). */
export type PlayerState = { score: number; sweapon: number } & Partial<Record<SpecialSlot, number>>

export const MAX_OBJS = 20
/** Phase shields on board (web: separate objects, max 5) */
export const MAX_PHASE = 5

/**
 * Inventory with the DOS semantics: `objs` keeps insertion order (link list), `p_objs` are the
 * equipped ones. `reg` = all weapons purchasable (the registered-version flag).
 */
export class Inventory {
  objs: InvObj[] = []
  /** Web: weapons offloaded in the shop (not on board: no cargo slot, not in the special cycle). */
  stored: InvObj[] = []
  p_objs: (InvObj | null)[] = new Array(Obj.LAST_OBJECT).fill(null)
  /** Web: BabyGunner pilots never lose weapons on low-shield hits. */
  keep = false
  /** Set to EMPTY by OBJS_Add (RAP.C g_oldsuper/g_oldshield). */
  onAdd: () => void = () => undefined

  constructor(
    public plr: PlayerState,
    public reg = true,
  ) {}

  load(list: InvObj[], stored: InvObj[] = []): void {
    this.objs = []
    this.stored = stored.map((o) => ({ ...o, inuse: false }))
    this.p_objs.fill(null)
    for (const o of list) {
      if (this.objs.length >= MAX_OBJS) break
      const cur = { ...o }
      this.objs.push(cur)
      if (cur.inuse) this.p_objs[cur.type] = cur
    }
  }

  save(): InvObj[] {
    return this.objs.map((o) => ({ ...o }))
  }

  saveStored(): InvObj[] {
    return this.stored.map((o) => ({ ...o }))
  }

  private remove(o: InvObj): void {
    const i = this.objs.indexOf(o)
    if (i >= 0) this.objs.splice(i, 1)
  }

  private equip(type: ObjType): boolean {
    for (const cur of this.objs) {
      if (cur.type === type && this.p_objs[type] === null) {
        cur.inuse = true
        this.p_objs[type] = cur
        return true
      }
    }
    return false
  }

  add(type: ObjType): Buy {
    if (type >= Obj.LAST_OBJECT) return Buy.ERROR
    this.onAdd()
    const lib = OBJ_LIB[type]
    if (!lib) return Buy.ERROR
    if (lib.moneyflag) {
      this.plr.score += lib.cost
      return Buy.GOTIT
    }
    if (!(this.reg || lib.game1flag)) return Buy.GOTIT
    const stack = lib.onlyflag ? this.objs.find((o) => o.type === type) : undefined
    if (stack) {
      if (stack.num >= lib.max_cnt) return Buy.SHIPFULL
      stack.num = Math.min(stack.num + lib.start_cnt, lib.max_cnt)
      return Buy.GOTIT
    }
    if (this.objs.length >= MAX_OBJS) return Buy.SHIPFULL
    this.addObj(type, lib.start_cnt, !!lib.specialw)
    return Buy.GOTIT
  }

  /** New object; the first of its type is equipped (and picked up by empty special slots). */
  private addObj(type: ObjType, num: number, specialw: boolean): void {
    const cur: InvObj = { type, num, inuse: false }
    this.objs.push(cur)
    if (this.p_objs[type] !== null) return
    cur.inuse = true
    this.p_objs[type] = cur
    if (specialw) for (const k of this.slots()) if (this.plr[k] === EMPTY) this.plr[k] = type
  }

  del(type: ObjType): void {
    const cur = this.p_objs[type]
    if (!cur) return
    this.remove(cur)
    this.p_objs[type] = null
    this.equip(type)
    this.dropSpecial(type)
  }

  /** Shop storage rows: equipped special weapons (to store) and stored types (to retrieve), by cost. */
  storageList(): { board: ObjType[]; stored: ObjType[] } {
    const byCost = (l: ObjType[]) =>
      [...new Set(l)].sort((a, b) => this.getCost(a) - this.getCost(b))
    return {
      board: byCost(
        this.objs.filter((o) => o.inuse && OBJ_LIB[o.type]?.specialw).map((o) => o.type),
      ),
      stored: byCost(this.stored.map((o) => o.type)),
    }
  }

  storedCount(type: ObjType): number {
    return this.stored.filter((o) => o.type === type).length
  }

  /** Equipped copy of a special weapon goes to storage (a spare takes its place). */
  store(type: ObjType): boolean {
    const cur = this.p_objs[type]
    if (!(cur && OBJ_LIB[type]?.specialw)) return false
    this.del(type)
    this.stored.push({ ...cur, inuse: false })
    return true
  }

  /** First stored copy of `type` back on board; false when the ship is full or none is stored. */
  retrieve(type: ObjType): boolean {
    const i = this.stored.findIndex((o) => o.type === type)
    const cur = this.stored[i]
    if (!cur || this.objs.length >= MAX_OBJS) return false
    this.stored.splice(i, 1)
    this.addObj(type, cur.num, true)
    return true
  }

  /** Slots in use: co-op slots only once set. */
  private slots(): SpecialSlot[] {
    return SLOTS.filter((k) => this.plr[k] !== undefined)
  }

  /** Every slot holding `type` steps to the next special weapon (it ran out, was lost or sold). */
  private dropSpecial(type: ObjType): void {
    for (const k of this.slots()) if (this.plr[k] === type) this.getNext(1, k)
  }

  getNext(dir = 1, slot: SpecialSlot = "sweapon"): void {
    let idx = WEAPON_ORDER.indexOf((this.plr[slot] ?? EMPTY) as ObjType)
    let setval = EMPTY
    for (const _ of WEAPON_ORDER) {
      idx = (idx + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length
      const pos = WEAPON_ORDER[idx] as ObjType
      const cur = this.p_objs[pos]
      if (cur?.num) {
        setval = pos
        break
      }
    }
    this.plr[slot] = setval
  }

  /** OBJS_Use: `shoot` is SHOTS_PlayerShoot. */
  use(type: ObjType, shoot: (t: ObjType) => boolean): boolean {
    const cur = this.p_objs[type]
    const lib = OBJ_LIB[type]
    if (!(cur && lib)) return false
    if (lib.shoot && shoot(type) && !lib.forever) cur.num--
    if (cur.num <= 0 && !lib.forever) {
      this.remove(cur)
      this.p_objs[type] = null
      this.equip(type)
      this.dropSpecial(type)
    }
    return true
  }

  sell(type: ObjType): number {
    const cur = this.p_objs[type]
    const lib = OBJ_LIB[type]
    if (!(cur && lib)) return 0
    this.plr.score += this.getResale(type)
    if (type === Obj.DETECT || type === Obj.RADAR) {
      // DOS only unequips it (and leaks the link); remove it for real
      this.remove(cur)
      this.p_objs[type] = null
      return 0
    }
    if (lib.onlyflag) {
      cur.num -= lib.start_cnt
      if (cur.num <= 0) {
        cur.num = 0
        if (!lib.forever) {
          this.remove(cur)
          this.p_objs[type] = null
          this.equip(type)
          this.dropSpecial(type)
        }
        return 0
      }
      return cur.num
    }
    this.del(type)
    return this.getTotal(type)
  }

  buy(type: ObjType): Buy {
    if (type === Obj.SUPER_SHIELD && this.getTotal(Obj.SUPER_SHIELD) >= MAX_PHASE)
      return Buy.SHIPFULL
    if (this.plr.score < this.getCost(type)) return Buy.NOMONEY
    const r = this.add(type)
    if (r === Buy.GOTIT) this.plr.score -= this.getCost(type)
    return r
  }

  getAmt(type: ObjType): number {
    return this.p_objs[type]?.num ?? 0
  }

  subAmt(type: ObjType, amt: number): number {
    const cur = this.p_objs[type]
    if (!cur) return 0
    cur.num = Math.max(0, cur.num - amt)
    return cur.num
  }

  getTotal(type: ObjType): number {
    return this.objs.filter((o) => o.type === type).length
  }

  getCost(type: ObjType): number {
    const lib = OBJ_LIB[type]
    if (!lib) return 99_999_999
    return lib.onlyflag ? lib.cost * lib.start_cnt : lib.cost
  }

  getResale(type: ObjType): number {
    if (!this.p_objs[type]) return 0
    return this.getCost(type) >> 1
  }

  isEquip(type: ObjType): boolean {
    return this.p_objs[type] !== null
  }

  canBuy(type: ObjType): boolean {
    const lib = OBJ_LIB[type]
    if (type >= Obj.LAST_OBJECT || !lib) return false
    if (type === Obj.FORWARD_GUNS && this.isEquip(type)) return false
    if (!(this.reg || lib.game1flag)) return false
    return this.getCost(type) !== 0
  }

  /** No room for another one: full stack, 5 phase shields or 20 objects on board (add/buy SHIPFULL). */
  full(type: ObjType): boolean {
    const lib = OBJ_LIB[type]
    if (!lib || lib.moneyflag) return false
    if (type === Obj.SUPER_SHIELD && this.getTotal(type) >= MAX_PHASE) return true
    const stack = lib.onlyflag ? this.objs.find((o) => o.type === type) : undefined
    if (stack) return stack.num >= lib.max_cnt
    return this.objs.length >= MAX_OBJS
  }

  canSell(type: ObjType): boolean {
    const cur = this.p_objs[type]
    const lib = OBJ_LIB[type]
    if (type >= Obj.LAST_OBJECT || !cur || !lib) return false
    // web change: the Twin Blasters stay on board (DOS lets you sell your only gun)
    if (type === Obj.FORWARD_GUNS) return false
    if (lib.onlyflag && type === Obj.ENERGY && cur.num <= lib.start_cnt) return false
    return cur.num >= lib.start_cnt
  }

  /** STORE.C MakeBuyItems: buyable items sorted by cost. */
  buyList(): ObjType[] {
    const out: ObjType[] = []
    for (let t = 0; t < Obj.LAST_OBJECT; t++)
      if (!OBJ_LIB[t]?.moneyflag && this.canBuy(t as ObjType)) out.push(t as ObjType)
    return out.sort((a, b) => this.getCost(a) - this.getCost(b))
  }

  /** STORE.C MakeSellItems: sellable items sorted by cost. */
  sellList(): ObjType[] {
    const out: ObjType[] = []
    for (let t = 0; t < Obj.LAST_OBJECT; t++) if (this.canSell(t as ObjType)) out.push(t as ObjType)
    return out.sort((a, b) => this.getCost(a) - this.getCost(b))
  }

  /** OBJS_MakeSpecial */
  makeSpecial(type: ObjType, slot: SpecialSlot = "sweapon"): boolean {
    if (!(this.p_objs[type] && OBJ_LIB[type]?.specialw)) return false
    this.plr[slot] = type
    return true
  }

  /** OBJS_AddEnergy */
  addEnergy(amt: number): number {
    let cur = this.p_objs[Obj.ENERGY]
    if (!cur) return 0
    const elib = OBJ_LIB[Obj.ENERGY] as ObjLib
    if (cur.num < elib.max_cnt) {
      if (cur.num === 0) return 0
      cur.num = Math.min(cur.num + amt, elib.max_cnt)
    } else {
      cur = this.p_objs[Obj.SUPER_SHIELD]
      if (!cur || cur.num === 0) return 0
      const slib = OBJ_LIB[Obj.SUPER_SHIELD] as ObjLib
      cur.num = Math.min(cur.num + (amt >> 2), slib.max_cnt)
    }
    return cur.num
  }

  /** OBJS_LoseObj: lose the current special weapon (of the hit ship), else the last losable item. */
  loseObj(slot: SpecialSlot = "sweapon"): boolean {
    if (this.keep) return false
    const sw = this.plr[slot] ?? EMPTY
    if (sw === EMPTY) {
      for (let type = Obj.LAST_OBJECT - 1; type >= 0; type--) {
        if (this.p_objs[type] && OBJ_LIB[type]?.loseit) {
          this.del(type as ObjType)
          break
        }
      }
    } else {
      this.del(sw as ObjType)
    }
    return true
  }
}

/** New pilot loadout (WINDOWS.C register dialog). */
export function newPilotObjs(inv: Inventory, baby = false): void {
  inv.add(Obj.FORWARD_GUNS)
  if (baby) inv.add(Obj.MINI_GUN)
  inv.add(Obj.ENERGY)
  inv.add(Obj.ENERGY)
  inv.add(Obj.ENERGY)
  inv.plr.score = 10_000
  inv.getNext()
}
