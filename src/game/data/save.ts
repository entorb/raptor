// Pilot + settings persistence (replaces LOADSAVE.C CHARxxxx.FIL files).
import { DIFF_NORMAL, DIFF_TRAIN } from "../sim/consts.ts"
import { type InvObj, OBJ_LIB, SLOTS } from "../sim/objects.ts"

/** co-op maximum (one special weapon slot per player) */
export const MAX_PLAYERS = SLOTS.length

export interface PilotSave {
  name: string
  score: number
  sweapon: number
  /** web: co-op team size 2..4 (desktop, fixed at creation; absent = 1); `name` is the team name */
  players?: number
  /** co-op: players 2..4's special weapons */
  sweapon2?: number
  sweapon3?: number
  sweapon4?: number
  /** legacy (before 4 players): `true` = 2P team, read as `players: 2` */
  coop?: boolean
  /** 0-based next wave of the Bravo sector (game_wave[0]) */
  wave: number
  /** Bravo sector difficulty (DIFF_EASY..DIFF_HARD) */
  diff: number
  objs: InvObj[]
  /** web: special weapons offloaded in the shop Storage tab */
  stored?: InvObj[]
  /** Bravo waves ever finished (unlocks replays); missing in old saves = `wave` */
  done?: number
  /** sector selected in the Hangar */
  sector?: Sector
  /** training waves finished (the training sector has 5) */
  train?: number
  /** web: Bugger Nest waves finished */
  nest?: number
  /** per level (`b<wave>`, `t<wave>`, `n<wave>`): completions and top-10 runs by earnings (descending) */
  stats?: Record<string, LevelStats>
}

/** Sectors in Hangar toggle order (a new sector also needs `sector.*` strings and its waves). */
export const SECTORS = ["train", "bravo", "nest"] as const
export type Sector = (typeof SECTORS)[number]

export interface LevelStats {
  n: number
  /** mission starts on this level, wins + fails + aborts (missing in old saves) */
  s?: number
  /** deaths on this level (missing in old saves) */
  f?: number
  top: TopRun[]
}

/** A top-10 run: credits earned and percent of enemies destroyed (missing in old saves). */
export interface TopRun {
  cr: number
  pct?: number
}

export interface Settings {
  music: number
  sfx: number
  /** fire continuously without holding a button (default on) */
  autoFire: boolean
}

const PILOTS_KEY = "raptor.pilots.v1"
export const MAX_NAME = 16
const SETTINGS_KEY = "raptor.settings.v1"

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // storage full or blocked (private mode): progress is kept for this session only
  }
}

export function isPilotSave(v: unknown): v is PilotSave {
  const p = v as PilotSave
  return (
    typeof p === "object" &&
    p !== null &&
    typeof p.name === "string" &&
    Number.isInteger(p.score) &&
    Number.isInteger(p.wave) &&
    Number.isInteger(p.diff) &&
    (p.done === undefined || Number.isInteger(p.done)) &&
    (p.train === undefined || Number.isInteger(p.train)) &&
    (p.nest === undefined || Number.isInteger(p.nest)) &&
    Array.isArray(p.objs) &&
    p.objs.every((o) => Number.isInteger(o.type) && Number.isInteger(o.num))
  )
}

/** All saved pilots, most recently saved first (`[0]` = Continue). */
export function loadPilots(): PilotSave[] {
  const list = read<unknown>(PILOTS_KEY)
  return Array.isArray(list) ? list.filter(isPilotSave).map(normalize) : []
}

const isStats = (v: unknown): v is LevelStats => {
  const s = v as LevelStats
  return typeof s === "object" && s !== null && Number.isInteger(s.n) && Array.isArray(s.top)
}

/** Drop malformed top-10 entries. */
function topRuns(top: unknown[]): TopRun[] {
  return top.flatMap((v) => {
    const r = v as TopRun
    if (typeof r !== "object" || r === null || !Number.isInteger(r.cr)) return []
    return [Number.isInteger(r.pct) ? { cr: r.cr, pct: r.pct } : { cr: r.cr }]
  })
}

/** Co-op team size from an untrusted save: 1..MAX_PLAYERS, legacy `coop: true` = 2. */
function coopPlayers(n: unknown, coop: unknown): number {
  if (Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_PLAYERS) return n as number
  return coop === true ? 2 : 1
}

/** Fill defaults and drop untrusted junk. */
function normalize(p: PilotSave): PilotSave {
  const stats = Object.fromEntries(
    Object.entries(typeof p.stats === "object" && p.stats ? p.stats : {})
      .filter(([, v]) => isStats(v))
      .map(([k, v]) => [
        k,
        {
          n: v.n,
          top: topRuns(v.top),
          ...(Number.isInteger(v.s) ? { s: v.s } : {}),
          ...(Number.isInteger(v.f) ? { f: v.f } : {}),
        },
      ]),
  )
  const { coop, players: n, sweapon2, sweapon3, sweapon4, ...rest } = p
  const players = coopPlayers(n, coop)
  const slots = { sweapon2, sweapon3, sweapon4 }
  const coopSlots = Object.entries(slots).filter(
    ([, v], i) => i + 2 <= players && Number.isInteger(v),
  )
  const q: PilotSave = {
    ...rest,
    ...(players > 1 ? { players } : {}),
    ...Object.fromEntries(coopSlots),
    stored: (Array.isArray(p.stored) ? p.stored : []).filter(
      (o) => o && Number.isInteger(o.num) && !!OBJ_LIB[o.type]?.specialw,
    ),
    sector:
      SECTORS.includes(p.sector as Sector) && p.diff !== DIFF_TRAIN ? p.sector : sectorDefault(p),
    stats,
  }
  return { ...q, train: q.train ?? 0 }
}

// BabyGunner pilots (DIFF_TRAIN) fly training only
const sectorDefault = (p: PilotSave): Sector => (p.diff === DIFF_TRAIN ? "train" : "bravo")

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function pilotNameTaken(name: string): boolean {
  return loadPilots().some((p) => sameName(p.name, name))
}

export function savePilot(p: PilotSave): void {
  write(PILOTS_KEY, [p, ...loadPilots().filter((q) => !sameName(q.name, p.name))])
}

export function deletePilot(name: string): void {
  write(
    PILOTS_KEY,
    loadPilots().filter((p) => !sameName(p.name, name)),
  )
}

export function loadSettings(): Settings {
  const s = read<Partial<Settings>>(SETTINGS_KEY) ?? {}
  const vol = (v: unknown, d: number) => (typeof v === "number" && v >= 0 && v <= 1 ? v : d)
  return {
    music: vol(s.music, 0.6),
    sfx: vol(s.sfx, 0.8),
    autoFire: typeof s.autoFire === "boolean" ? s.autoFire : true,
  }
}

export function saveSettings(s: Settings): void {
  write(SETTINGS_KEY, s)
}

export function newPilotSave(name: string, diff = DIFF_NORMAL, players = 1): PilotSave {
  return {
    ...(players > 1 ? { players } : {}),
    name,
    score: 0,
    sweapon: -1,
    wave: 0,
    diff,
    objs: [],
    sector: "train",
    train: 0,
    stats: {},
  }
}
