// Gameplay: runs the DOS-exact sim at its fixed rate (FRAME_MS) and renders it with the new art,
// interpolating positions between sim frames.
import { type GameObjects, Scene, TintModes } from "phaser"
import { HUD_BAR } from "../art/fx.ts"
import { PLAYER_PAL, PLAYER2_PAL, PLAYER3_PAL, PLAYER4_PAL } from "../art/ships.ts"
import { buildNestTextures, buildTrainingTextures } from "../art/textures.ts"
import { getAudio, WAVE_SONGS } from "../audio/audio.ts"
import {
  afterWave,
  isReplay,
  type Loadout,
  levelKey,
  loadout,
  recordFail,
  recordStart,
  refillShield,
  sectorDiff,
  topHeader,
  topRunLine,
  type WaveResult,
  waveMap,
  withLoadout,
} from "../campaign.ts"
import { DEMOS } from "../data/ep1.ts"
import { SCALE } from "../data/playfield.ts"
import { loadPilots, loadSettings, type Sector, savePilot } from "../data/save.ts"
import { t as tr } from "../i18n/i18n.ts"
import type { StringKey } from "../i18n/strings.ts"
import { fullscreenNeedsInstall, toggleFullscreen } from "../input/fullscreen.ts"
import { GameInput, SPECIAL_KEYS } from "../input/gameInput.ts"
import { padSeats } from "../input/gamepad.ts"
import { Effects } from "../render/effects.ts"
import { TerrainView } from "../render/terrainView.ts"
import { currentPilot, godMode, reloadPilot, setGodMode, setPilot } from "../session.ts"
import {
  DIFF_HARD,
  FRAME_MS,
  MAP_BOTTOM,
  MAP_COLS,
  MAX_SHIELD,
  Obj,
  type ObjType,
} from "../sim/consts.ts"
import { bossDistance, enemyBaseDamage, type Ship } from "../sim/enemy.ts"
import { ES_LASER } from "../sim/eshot.ts"
import { Inventory, OBJ_LIB, type SpecialSlot } from "../sim/objects.ts"
import { type DemoFrame, type PlayerShip, World } from "../sim/world.ts"
import { bindKeys, changeVolume, glowText, pctLabel, UI } from "../ui/textMenu.ts"
import type { HangarData } from "./Hangar.ts"

export interface GameData {
  wave?: number
  sector?: Sector
  /** index into DEMOS: attract-mode playback */
  demo?: number
}

const D = {
  stars: 0,
  terrain: 10,
  groundShadow: 15,
  groundAnim: 20,
  groundEnemy: 22,
  skyShadow: 23,
  airAnim: 30,
  airEnemy: 40,
  shots: 45,
  bonus: 48,
  player: 50,
  high: 60,
  eshots: 65,
  hud: 90,
  overlay: 100,
}

/** shadow look: violet rim under a dark core, visible on dark space and bright terrain alike */
const SHADOW_LAYERS = [
  { id: "r", color: 0x8a_5c_ff, alpha: 0.1, scale: 1, depth: 0 },
  { id: "c", color: 0x0a_04_18, alpha: 0.1, scale: 0.86, depth: 1 },
]
/** SHADOWS.C SHADOW_Draw: G3D_DIST / (MAXZ - view z) = 200 / (1280 - 1000), toward (160, 100) */
const SKY_SHADOW = 200 / 280

/** One player ship's sprites (co-op: one per player). */
interface ShipView {
  img: GameObjects.Image
  glow: GameObjects.Image
  shield: GameObjects.Image
  prev: { x: number; y: number }
}

/** per player: engine glow / weapon strip frame tint (`ships.ts PLAYER*_PAL` engine) */
const PLAYER_TINTS = [0x39_d0_ff, 0xff_a0_40, 0x5c_ff_8a, 0xff_4f_a3]
/** per player: ship texture */
const PLAYER_TEX = ["player", "player2", "player3", "player4"]
/** Mission banner / end text name per sector. */
const SECTOR_TITLE: Record<Sector, StringKey> = {
  train: "game.trainSim",
  bravo: "sector.bravoName",
  nest: "sector.nestName",
}
/** Parallax backdrops (far to near) per sector look. */
const BACKDROPS: Record<Sector, string[]> = {
  bravo: ["nebula", "stars-far", "stars-near"],
  train: ["sim-floor", "sim-dots", "sim-grid"],
  nest: ["hive-deep", "hive-spores", "hive-veins"],
}
/** report header colors: the players' engine glow */
const PLAYER_COLORS = ["#39d0ff", "#ffa040", "#5cff8a", "#ff4fa3"]

/** results panel: value column x per player count (right of the labels at x -250) */
const REPORT_COLS = [[160], [90, 220], [40, 140, 240], [-10, 80, 170, 260]]

/** results panel column header of player `i` of `n` (3+ columns are too narrow for "PLAYER n") */
/** gold, silver, bronze, steel */
const MEDAL_COLORS = [0xff_d2_3d, 0xc8_d0_dc, 0xcd_7f_32, 0x6a_72_80]
/** mission report row: `nums` rank the co-op medals (`low` = lower is better), `bar` = draw them as % bars */
type ReportRow = {
  label: string
  vals: string[]
  nums?: (number | null)[]
  bar?: boolean
  low?: boolean
}
const reportHead = (i: number, n: number) => (n > 2 ? `P${i + 1}` : tr("game.player", { n: i + 1 }))

/** player bank frame (0..6) */
const playerFrame = (s: PlayerShip) => String(Math.max(0, Math.min(6, s.pic)))

interface Tracked {
  obj: GameObjects.Image
  px: number
  py: number
  x: number
  y: number
  seen: boolean
}

/** Playback loadout for the attract demos (INPUT.C DEMO_MakePlayer, game 0). */
/** Results panel suffix: a new personal best (rank 1) or the place this run took in the top 10. */
function rankSuffix(rank: number | null, runs: number): string {
  if (rank === 1 && runs > 1) return `  ·  ${tr("game.newBest")}`
  return rank === null ? "" : `  ·  ${tr("game.rank", { n: rank })}`
}

function demoLoadout(): Loadout {
  const plr = { score: 0, sweapon: -1 }
  const inv = new Inventory(plr)
  inv.add(Obj.FORWARD_GUNS)
  for (let i = 0; i < 4; i++) inv.add(Obj.ENERGY)
  inv.add(Obj.DETECT)
  plr.score = 10_000
  for (const t of [
    Obj.MICRO_MISSLE,
    Obj.MEGA_BOMB,
    Obj.MINI_GUN,
    Obj.AIR_MISSLE,
    Obj.TURRET,
    Obj.DEATH_RAY,
  ])
    inv.add(t)
  inv.getNext()
  return { plr, inv }
}

const demoFrame = (r: number[]): DemoFrame => ({
  b: [r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0],
  px: r[4] ?? 0,
  py: r[5] ?? 0,
  pic: r[6] ?? 0,
})

export class Game extends Scene {
  private world!: World
  private lo!: Loadout
  private input2!: GameInput
  private terrain!: TerrainView
  private fx!: Effects
  private acc = 0
  private wave = 0
  /** DOS map index of `wave` (seed, terrain, song) */
  private mapWave = 0
  private sector: Sector = "bravo"
  private unitPrefix = "u-"
  private demo = -1
  private startScore = 0
  private prevScroll = 0
  private scroll = 0
  private tracked = new Map<string, Tracked>()
  private beams!: GameObjects.Graphics
  private views: ShipView[] = []
  private seenAnims = new Set<number>()
  private hud!: {
    g: GameObjects.Graphics
    /** shield bars: dim frame above, lit segments below the fill level (cropped images) */
    bars: { off: GameObjects.Image; on: GameObjects.Image }[]
    score: GameObjects.Text
    /** special weapon per player (co-op: player 1 leftmost) */
    specials: GameObjects.Image[]
    warn: GameObjects.Text
    banner: GameObjects.Text
    weaponName: GameObjects.Text
    novas: GameObjects.Image[]
    killPct: GameObjects.Text
  }
  /** Bottom strip: special weapons on board with their keys (tap to select on touch). */
  private weaponBar: {
    sig: string
    items: { t: ObjType; x: number; objs: GameObjects.GameObject[] }[]
  } = { sig: "", items: [] }
  /** special weapon per player, for the switch flash */
  private lastWeapons: number[] = []
  private novaBtn: GameObjects.Image | null = null
  private touchIcons: GameObjects.Image[] = []
  private stars!: GameObjects.TileSprite[]
  private paused = false
  private pauseLayer: GameObjects.Container | null = null
  private pauseItems: { t: GameObjects.Text; fn: () => void; adjust?: (d: number) => void }[] = []
  private pauseCursor = 0
  /** co-op: one gamepad status per player (briefing / pause menu), redrawn on seat changes */
  private seatTexts: GameObjects.Text[] = []
  private seatVersion = -1
  private seatHint: GameObjects.Text | null = null
  /** co-op: player whose gamepad was disconnected in flight (pause menu message) */
  private lostPad: number | null = null
  /** LEFT/RIGHT in the pause menu: step through the special weapons on board */
  private pauseWeaponStep: ((d: number) => void) | null = null
  private ended = false
  private shakeAmt = 0
  private briefing: GameObjects.Container | null = null
  /** The sim holds until the briefing is confirmed (web change: DOS starts right away). */
  private waiting = false
  /** A start key went down in this scene (the Hangar's Enter must not confirm on its keyup). */
  private startArmed = false
  private shownKills = 0
  /** boss radar: distance at mission start = full bar */
  private radarStart = 0
  private shieldLit = 0
  private seenRecharges = 0

  constructor() {
    super("Game")
  }

  init(data: GameData): void {
    this.demo = data?.demo ?? -1
    this.wave = data?.wave ?? 0
    this.sector = data?.sector ?? "bravo"
    this.acc = 0
    this.paused = false
    this.pauseLayer = null
    this.seatTexts = []
    this.seatVersion = -1
    this.seatHint = null
    this.lostPad = null
    this.ended = false
    this.tracked = new Map()
    this.seenAnims = new Set()
    this.shakeAmt = 0
    this.briefing = null
    this.waiting = false
    this.startArmed = false
    this.shownKills = 0
    this.radarStart = 0
    this.shieldLit = 0
    this.seenRecharges = 0
    this.weaponBar = { sig: "", items: [] }
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: shortcut: existing complex logic, refactor when touched next
  create(): void {
    this.novaBtn = null
    this.touchIcons = []
    let diff: number
    let players = 1
    let frames: DemoFrame[] | null = null
    if (this.demo >= 0) {
      const rec = DEMOS[this.demo % DEMOS.length] as number[][]
      frames = rec.map(demoFrame)
      this.wave = frames[0]?.py ?? 0
      this.lo = demoLoadout()
      diff = DIFF_HARD
    } else {
      const p = currentPilot()
      if (!p) {
        this.scene.start("Menu")
        return
      }
      this.lo = loadout(p)
      diff = sectorDiff(p, this.sector)
      players = p.players ?? 1
    }
    this.startScore = this.lo.plr.score
    // demos fly bravo maps; the sector wave may differ from the DOS map (training beginner wave)
    const { index, map } = waveMap(frames ? "bravo" : this.sector, this.wave)
    this.mapWave = index
    this.world = new World(index, this.lo.plr, this.lo.inv, diff, map, players)
    padSeats.players = frames ? 1 : players
    padSeats.takeLost()
    if (frames) this.world.playDemo(frames)
    else this.world.god = godMode()

    // training: a holographic simulator (target drones, grid deck) instead of a real fight;
    // nest: insect swarms over an organic hive
    const look: Sector = frames ? "bravo" : this.sector
    if (look === "train") buildTrainingTextures(this)
    if (look === "nest") buildNestTextures(this)
    this.unitPrefix = look === "train" ? "ut-" : "u-"
    this.stars = BACKDROPS[look].map((k) =>
      this.add.tileSprite(480, 300, 960, 600, k).setDepth(D.stars),
    )
    this.terrain = new TerrainView(this, index, map?.flats ?? [], D.terrain, look, map?.tiles)
    this.scroll = this.prevScroll = this.scrollY()
    this.terrain.prepare(this.scroll)
    this.fx = new Effects(this, D.groundAnim, D.airAnim, look)
    this.beams = this.add.graphics().setDepth(D.shots).setBlendMode("ADD")
    this.views = this.world.ships.map((s, i) => this.shipView(s, i))

    this.input2 = new GameInput(this, players)
    this.input2.onButton = (id) => {
      if (id === "pause") this.togglePause()
      else if (id === "auto") this.input2.toggleAutoFire()
      else if (id.startsWith("w")) this.input2.selectWeapon(Number(id.slice(1)) as ObjType)
    }
    this.createHud()
    this.bindSceneKeys()
    this.bindDemoExit()
    const songs = WAVE_SONGS[this.demo >= 0 ? "bravo" : this.sector]
    getAudio().playSong(this, songs[this.demo >= 0 ? this.mapWave : this.wave] ?? "bravo1")
    this.game.events.on("blur", this.autoPause, this)
    this.events.once("shutdown", () => {
      this.game.events.off("blur", this.autoPause, this)
      padSeats.players = 1
      padSeats.edit = false
      getAudio().stopAll()
      this.terrain.destroy()
    })
  }

  private bindSceneKeys(): void {
    const kb = this.input.keyboard
    kb?.on("keydown-ESC", () => (this.demo >= 0 ? this.finishDemo() : this.togglePause()))
    kb?.on("keydown-P", () => this.demo < 0 && this.togglePause())
    bindKeys(this, () => true, {
      up: () => this.pauseMove(-1),
      down: () => this.pauseMove(1),
      left: () => (this.waiting ? this.stepSeat(-1) : this.pauseLeftRight(-1)),
      right: () => (this.waiting ? this.stepSeat(1) : this.pauseLeftRight(1)),
      confirm: () => this.pauseActivate(),
    })
    kb?.on("keydown-SPACE", () => {
      if (!(this.paused || this.waiting || this.ended) && this.demo < 0)
        this.input2.toggleAutoFire()
    })
    // start on keyup: a held Enter/Space would fire a nova bomb or shots in the first frame
    for (const k of ["ENTER", "SPACE"]) {
      kb?.on(`keydown-${k}`, () => {
        this.startArmed = this.waiting
      })
      kb?.on(`keyup-${k}`, () => this.startArmed && this.startMission())
    }
  }

  private bindDemoExit(): void {
    if (this.demo < 0) return
    this.input.on("pointerdown", () => this.finishDemo())
    this.input.keyboard?.on("keydown", () => this.finishDemo())
  }

  private shipView(s: PlayerShip, i: number): ShipView {
    const glow = this.add
      .image(0, 0, "dot")
      .setDepth(D.player - 1)
      .setBlendMode("ADD")
      .setTint(PLAYER_TINTS[i] ?? 0x39_d0_ff)
    const img = this.add.image(0, 0, PLAYER_TEX[i] ?? "player", "3").setDepth(D.player)
    const shield = this.add
      .image(0, 0, "dot")
      .setDepth(D.high)
      .setBlendMode("ADD")
      .setTint(0x46_e0_ff)
      .setScale(4)
      .setAlpha(0)
    return { img, glow, shield, prev: { x: s.cx, y: s.cy } }
  }

  private autoPause(): void {
    if (!(this.paused || this.ended) && this.demo < 0) this.togglePause()
  }

  private sectorTitle(): string {
    return tr(SECTOR_TITLE[this.sector])
  }

  private scrollY(): number {
    const t = this.world.tiles
    return (t.tilepos / MAP_COLS) * 32 - t.tileyoff
  }

  update(_time: number, delta: number): void {
    if (!this.world || this.ended) return
    const bg = (this.scroll * SCALE) / 3
    this.stars[0]?.setTilePosition(0, bg * 0.15)
    this.stars[1]?.setTilePosition(0, bg * 0.3)
    this.stars[2]?.setTilePosition(0, bg * 0.6)
    this.updateSeats()
    if (this.paused) return
    if (this.waiting) {
      this.render(0)
      return
    }
    this.acc += Math.min(delta, 250)
    while (this.acc >= FRAME_MS && !this.ended) {
      this.acc -= FRAME_MS
      this.simStep()
    }
    this.render(this.acc / FRAME_MS)
  }

  private simStep(): void {
    const w = this.world
    for (const t of this.tracked.values()) {
      t.px = t.x
      t.py = t.y
    }
    this.prevScroll = this.scrollY()
    w.ships.forEach((s, i) => {
      const v = this.views[i]
      if (v) v.prev = { x: s.cx, y: s.cy }
    })
    const p1 = w.ships[0] as PlayerShip
    this.input2.setShip(p1.cx, p1.cy)
    const nova = w.shots.find((s) => s.lib.type === Obj.MEGA_BOMB)
    const novaAt = nova && { x: nova.x + nova.lib.hlx, y: nova.y + nova.lib.hly }
    const running = w.step(this.input2.read())
    // startfadeflag (mega bomb detonation) just turned into fadeflag with fadecnt 0
    if (novaAt && w.fadeflag && w.fadecnt === 0) {
      this.fx.nova(novaAt.x * SCALE, novaAt.y * SCALE)
      this.shakeAmt = Math.max(this.shakeAmt, 10)
    }
    const audio = getAudio()
    // co-op: listen from between the ships
    const ear = (k: "cx" | "cy") => w.ships.reduce((a, s) => a + s[k], 0) / w.ships.length
    audio.play(w.sfxEvents, ear("cx"), ear("cy"))
    audio.bossLoop(w.bossLoop)
    for (const k of w.kills) this.fx.wreck(k.x, k.y, k.w, k.h)
    for (const p of w.pickups) this.pickupText(p.type, p.x, p.y)
    for (const a of w.anims) {
      if (this.seenAnims.has(a.id)) continue
      this.seenAnims.add(a.id)
      this.fx.spawn(a, (n) => {
        this.shakeAmt = Math.max(this.shakeAmt, n)
      })
    }
    if (this.seenAnims.size > 4000) this.seenAnims = new Set(w.anims.map((a) => a.id))
    if (!running) this.end()
  }

  /** Get or create the image tracked under `key`, updating its sim position. */
  private track(
    key: string,
    tex: string,
    frame: string | number,
    x: number,
    y: number,
    depth: number,
  ): Tracked {
    let t = this.tracked.get(key)
    if (!t) {
      t = {
        obj: this.add.image(0, 0, tex, String(frame)).setDepth(depth),
        px: x,
        py: y,
        x,
        y,
        seen: true,
      }
      this.tracked.set(key, t)
    } else if (t.obj.texture.key !== tex || t.obj.frame.name !== String(frame))
      t.obj.setTexture(tex, String(frame))
    t.x = x
    t.y = y
    t.seen = true
    return t
  }

  private render(alpha: number): void {
    const w = this.world
    const lerp = (a: number, b: number) => (Math.abs(b - a) > 40 ? b : a + (b - a) * alpha)
    this.scroll = lerp(this.prevScroll, this.scrollY())
    this.shakeAmt *= 0.85
    const shake =
      w.shake + (this.shakeAmt > 0.3 ? Math.sin(this.time.now * 0.09) * this.shakeAmt : 0)
    this.cameras.main.setScroll(-shake * SCALE * 0.5, 0)
    this.terrain.update(this.scroll, 0, w.tiles)
    // scroll-relative drift for ground objects (they move 1px per sim frame with the map)
    for (const t of this.tracked.values()) t.seen = false

    this.trackWorld(w)
    for (const [key, t] of this.tracked) {
      if (!t.seen) {
        t.obj.destroy()
        this.tracked.delete(key)
        continue
      }
      t.obj.setPosition(lerp(t.px, t.x) * SCALE, lerp(t.py, t.y) * SCALE)
    }

    this.drawBeams(lerp)
    for (const [i, s] of w.ships.entries()) this.renderShip(s, this.views[i], lerp)
    this.updateHud()
  }

  private renderShip(
    s: PlayerShip,
    v: ShipView | undefined,
    lerp: (a: number, b: number) => number,
  ): void {
    if (!v) return
    const w = this.world
    const px = lerp(v.prev.x, s.cx) * SCALE
    const py = lerp(v.prev.y, s.cy) * SCALE
    v.img.setVisible(w.draw_player).setFrame(playerFrame(s))
    v.img.setPosition(px, py)
    v.glow
      .setVisible(w.draw_player)
      .setPosition(px, py + 44)
      .setScale(
        1.3 + 0.2 * Math.sin(this.time.now * 0.05),
        2.2 + 0.3 * Math.sin(this.time.now * 0.07),
      )
      .setAlpha(0.8)
    const shieldHit = w.anims.some((a) => a.lib.kind === "SHIPGLOW_BLK" && a.ship === s)
    v.shield.setPosition(px, py).setAlpha(shieldHit ? 0.55 : Math.max(0, v.shield.alpha - 0.05))
  }

  /** Mark every visible sim object as seen (creating/updating its sprite). */
  private trackWorld(w: World): void {
    for (const s of w.enemies.ships) this.trackShip(w, s)
    // RAP.C: SHADOW_Add for the player while draw_player (co-op: every ship)
    if (w.draw_player)
      for (const [i, s] of w.ships.entries())
        this.trackShadow(`p${i}`, PLAYER_TEX[i] ?? "player", playerFrame(s), s.cx, s.cy, true)
    this.trackShots(w)
    this.trackBonuses(w)
  }

  private slotToPalette(slot: SpecialSlot): number {
    const pal: { accent: string } =
      {
        sweapon: PLAYER_PAL,
        sweapon2: PLAYER2_PAL,
        sweapon3: PLAYER3_PAL,
        sweapon4: PLAYER4_PAL,
      }[slot] ?? PLAYER_PAL
    return Number.parseInt(pal.accent.slice(1), 16)
  }

  private trackShots(w: World): void {
    for (const s of w.shots) {
      if (s.lib.beam === "beam" || s.lib.beam === "line") continue
      const t = this.track(
        `s${s.id}`,
        `shot-${s.lib.key}`,
        "__BASE",
        s.x + s.lib.hlx,
        s.y + s.lib.hly,
        D.shots,
      )
      if (s.owner) {
        t.obj.setTint(this.slotToPalette(s.owner.slot))
      }
      if (s.lib.type === Obj.MEGA_BOMB) t.obj.setScale(1.8 + 0.2 * Math.sin(w.frame * 0.6))
    }
    for (const e of w.eshots) {
      if (e.type === ES_LASER) continue // laser: drawn as a beam
      const key = `shot-${e.lib.key}`
      this.track(`q${e.id}`, key, "__BASE", e.x + e.lib.xoff, e.y + e.lib.yoff, D.eshots)
    }
  }

  private trackBonuses(w: World): void {
    for (const b of w.bonuses) {
      const t = this.track(
        `b${b.id}`,
        `pickup-${b.dflag ? Obj.ITEMBUY6 : b.type}`,
        "__BASE",
        b.bx + 8,
        b.by + 8,
        D.bonus,
      )
      // collected crystal: the sim keeps it 50 frames (BONUS countdown), the art fades in 15
      t.obj.setAlpha(b.dflag ? Math.max(0, (b.countdown - 35) / 15) : 1)
      t.obj.setScale(0.75 + 0.08 * Math.sin(w.frame * 0.4))
    }
  }

  private trackShip(w: World, s: Ship): void {
    const frames = Math.max(1, s.lib.num_frames)
    const t = this.track(
      `e${s.id}`,
      `${this.unitPrefix}${s.lib.iname}`,
      s.curframe % frames,
      s.x + s.width / 2,
      s.y + s.height / 2,
      s.groundflag ? D.groundEnemy : D.airEnemy,
    )
    if (s.hits < s.lib.hits * 0.3 && w.frame % 4 < 2) t.obj.setTint(0xff_90_90)
    else t.obj.clearTint()
    // ENEMY_Think: curlib->shadow -> SHADOW_GAdd (ground) / SHADOW_Add (air)
    if (s.lib.shadow)
      this.trackShadow(
        `e${s.id}`,
        `${this.unitPrefix}${s.lib.iname}`,
        s.curframe % frames,
        s.x + s.width / 2,
        s.y + s.height / 2,
        !s.groundflag,
      )
  }

  /**
   * SHADOWS.C: a darkened silhouette of the sprite (center cx/cy, DOS px). Ground (SHADOW_GAdd):
   * 3 px left, 4 px down. Sky (SHADOW_Add): 10 px left, 20 px down, then projected toward the
   * screen center, so it shrinks and slides onto the screen before the ship does.
   */
  private trackShadow(
    key: string,
    tex: string,
    frame: string | number,
    cx: number,
    cy: number,
    sky: boolean,
  ): void {
    const x = sky ? 160 + (cx - 10 - 160) * SKY_SHADOW : cx - 3
    const y = sky ? 100 + (cy + 20 - 100) * SKY_SHADOW : cy + 4
    const depth = sky ? D.skyShadow : D.groundShadow
    for (const layer of SHADOW_LAYERS) {
      const k = `h${layer.id}${key}`
      const fresh = !this.tracked.has(k)
      const { obj } = this.track(k, tex, frame, x, y, depth + layer.depth)
      if (fresh)
        obj
          .setTint(layer.color)
          .setTintMode(TintModes.FILL)
          .setAlpha(layer.alpha)
          .setScale(layer.scale * (sky ? SKY_SHADOW : 1))
    }
  }

  private drawBeams(lerp: (a: number, b: number) => number): void {
    const w = this.world
    const g = this.beams
    g.clear()
    for (const s of w.shots) {
      if (s.lib.beam !== "beam") continue
      const x = (s.x + s.lib.hlx) * SCALE
      const top = Math.max(0, s.move.y2) * SCALE
      const bottom = s.y * SCALE
      // SHOTS_Display S_BEAM: the picture tiled from move.y2 down to y (laser 4, death ray 8 DOS px
      // wide) plus the muzzle flash (LASERPOW/DETHPOW) at the ship
      const ray = s.lib.type === Obj.DEATH_RAY
      const color = ray ? 0xff_e0_3d : 0xff_3d_d2
      const half = ray ? 12 : 6
      g.fillStyle(color, 0.4).fillRect(x - half, top, half * 2, bottom - top)
      g.fillStyle(0xff_ff_ff, 0.9).fillRect(x - half / 3, top, (half * 2) / 3, bottom - top)
      g.fillStyle(color, 0.8).fillCircle(x, top, half)
      g.fillStyle(color, 0.6).fillCircle(x, bottom, half * 1.6)
    }
    for (const e of w.eshots) {
      if (e.type !== 5) continue
      const x = (e.x + 4) * SCALE
      g.fillStyle(0xff_2e_2e, 0.4).fillRect(x - 6, e.y * SCALE, 12, (e.move.y2 - e.y) * SCALE)
      g.fillStyle(0xff_e0_e0, 0.9).fillRect(x - 2, e.y * SCALE, 4, (e.move.y2 - e.y) * SCALE)
    }
    for (const b of w.turretBeams) {
      const i = w.ships.indexOf(b.ship)
      const v = this.views[i]
      if (!v) continue
      const pcx = lerp(v.prev.x, b.ship.cx) * SCALE
      const pcy = lerp(v.prev.y, b.ship.cy) * SCALE
      g.lineStyle(9, 0xff_3d_d2, 0.35).lineBetween(pcx, pcy, b.x * SCALE, b.y * SCALE)
      g.lineStyle(3, 0xff_ff_ff, 0.95).lineBetween(pcx, pcy, b.x * SCALE, b.y * SCALE)
    }
  }

  private pickupText(type: ObjType, x: number, y: number): void {
    const money: Partial<Record<number, string>> = {
      [Obj.ITEMBUY6]: "+50 CR",
      [Obj.ENERGY]: tr("game.pickupShield"),
    }
    const label =
      money[type] ?? tr(OBJ_LIB[type]?.moneyflag ? "game.pickupCredits" : "game.pickupWeapon")
    const t = this.add
      .text(x * SCALE, y * SCALE, label, {
        fontFamily: UI.font,
        fontSize: "20px",
        color: UI.gold,
        fontStyle: "bold",
      })
      .setOrigin(0.5)
      .setDepth(D.hud - 1)
    this.tweens.add({
      targets: t,
      y: t.y - 50,
      alpha: 0,
      duration: 900,
      onComplete: () => t.destroy(),
    })
  }

  private createHud(): void {
    const g = this.add.graphics().setDepth(D.hud)
    const bars = (["hudbar-shield", "hudbar-energy"] as const).map((tex, i) => {
      const img = (key: string) =>
        this.add
          .image(i ? 927 : 15, 56, key)
          .setOrigin(0)
          .setDepth(D.hud)
      return { off: img("hudbar-off"), on: img(tex) }
    })
    // x/y are the glyph edge shifted outward by the 15 px glow padding
    const hudNum = (x: number, originX: number) =>
      this.add
        .text(x, 21, "", { fontFamily: UI.mono, fontSize: "26px", color: "#ffffff" })
        .setOrigin(originX, 0)
        .setDepth(D.hud)
        .setShadow(0, 0, UI.accent, 10, true, true)
        .setPadding(15)
    const score = hudNum(57, 0)
    // below the kill counter, right-aligned with it
    // co-op: player 1's weapon leftmost, the last player's right-aligned
    const n = this.world.ships.length
    const specials = this.world.ships.map((_, i) =>
      this.add
        .image(868 - (n - 1 - i) * 54, 96, "pickup-3")
        .setDepth(D.hud)
        .setScale(0.9),
    )
    const warn = this.add
      .text(480, MAP_BOTTOM * SCALE, "", {
        fontFamily: UI.font,
        fontSize: "22px",
        color: UI.warn,
        fontStyle: "bold",
        align: "center",
      })
      .setOrigin(0.5)
      .setDepth(D.hud)
    const bannerText = `${this.sectorTitle()}\n${tr("wave")} ${this.wave + 1}`
    const banner = glowText(this, 480, 110, bannerText, 40, 20)
      .setAlign("center")
      .setDepth(D.overlay)
    if (this.demo >= 0) banner.setText(tr("game.demo")).setY(250)
    if (this.demo < 0) {
      this.briefing = this.controlsPanel(160).setDepth(D.overlay)
      this.waiting = true
    } else this.tweens.add({ targets: banner, alpha: 0, delay: 5200, duration: 800 })
    this.input2.onAutoFire = (on) =>
      this.toast(tr("game.autoFire", { state: tr(on ? "on" : "off") }))
    this.input2.onGod = () => this.toggleGod()
    const weaponName = glowText(this, 480, 62, "", 24, 12).setDepth(D.hud).setAlpha(0)
    this.lastWeapons = this.weapons()
    const novas = Array.from({ length: 5 }, (_, i) =>
      this.add.image(64 + i * 22, 578, "shot-MEGABM_BLK").setDepth(D.hud),
    )
    // mirrors the credits (57, 21): glyphs end at x 888 = 960 - 72
    const killPct = hudNum(903, 1)
    this.hud = { g, bars, score, specials, warn, banner, weaponName, novas, killPct }
    if (this.demo < 0) {
      this.input2.buttons = [
        { id: "pause", x: 40, y: 40, r: 44 },
        { id: "mega", x: 890, y: 270, r: 64 }, // right thumb: above the weapon cycle, left thumb steers
        { id: "cycle", x: 890, y: 400, r: 64 },
        { id: "auto", x: 890, y: 530, r: 44 },
      ]
      this.novaBtn = this.add
        .image(890, 270, `icon-${Obj.MEGA_BOMB}`)
        .setScale(0.6)
        .setAlpha(0.85)
        .setDepth(D.hud)
        .setVisible(false)
      this.touchIcons = [
        this.add.image(890, 400, "btn-cycle").setScale(0.6),
        this.add.image(890, 530, "btn-auto").setScale(0.6),
      ]
      for (const i of this.touchIcons) i.setAlpha(0.85).setDepth(D.hud).setVisible(false)
    }
  }

  /** Filled button (panel-relative x 0) with the Enter key hint on desktop. */
  private pillButton(y: number, label: string, onTap: () => void): GameObjects.Text {
    const btn = this.add
      .text(0, y, label, {
        fontFamily: UI.font,
        fontSize: "26px",
        color: "#ffffff",
        backgroundColor: "#1d3a5c",
      })
      .setOrigin(0.5)
      .setPadding(28, 8, 28, 8)
      .setInteractive({ useHandCursor: true })
    btn.on("pointerup", onTap)
    return btn
  }

  /** Special weapons on board, in key order. */
  private specials() {
    return SPECIAL_KEYS.filter(([, , t]) => this.world.inv.isEquip(t))
  }

  private isTouch(): boolean {
    return this.input2.touchMode || globalThis.matchMedia?.("(pointer: coarse)").matches === true
  }

  /** Mission briefing: all controls plus the keys of the special weapons on board. */
  private controlsLines(): string[] {
    const fire = tr(this.input2.autoFire ? "on" : "off")
    const specials = this.specials().map(([, key, t]) => `${key}  ${OBJ_LIB[t]?.name ?? ""}`)
    const lines = this.isTouch()
      ? [
          tr("ctl.touchSteer"),
          tr("ctl.touchFire", { state: fire }),
          ...(specials.length ? [tr("ctl.touchSpecial")] : []),
          tr("ctl.touchNova"),
          tr("ctl.touchPause"),
        ]
      : this.keyboardLines(fire)
    // OBJS_Think: no recharge on hard
    if (this.world.curplr_diff < DIFF_HARD) lines.push(tr("ctl.recharge"))
    if (specials.length) {
      lines.push("", tr(this.specialsHeader()), ...specials)
    } else lines.push("", tr("ctl.noSpecials"))
    return lines
  }

  private keyboardLines(fire: string): string[] {
    const n = this.world.ships.length
    const coop = (["ctl.p1", "ctl.p2", "ctl.p3", "ctl.p4"] as const).slice(0, n).map((k) => tr(k))
    const keys = n > 1 ? coop : [tr("ctl.move"), tr("ctl.special"), tr("ctl.nova")]
    return [...keys, tr("ctl.pause"), tr("ctl.autoFire", { state: fire })]
  }

  private specialsHeader() {
    if (this.isTouch()) return "ctl.specialsTouch"
    return this.world.ships.length > 1 ? "ctl.specialsKeysP1" : "ctl.specialsKeys"
  }

  /** Briefing panel with the start button, its top at `top` (below the banner) when it fits. */
  private controlsPanel(top: number): GameObjects.Container {
    const text = this.add
      .text(0, 0, this.controlsLines().join("\n"), {
        fontFamily: UI.mono,
        fontSize: "17px",
        color: UI.text,
        lineSpacing: 5,
      })
      .setOrigin(0.5)
    // co-op: gamepad seats between the text and the button
    const extra = this.world.ships.length > 1 ? 60 : 0
    const btn = this.pillButton(text.height / 2 + 4 + extra / 2, `▶ ${tr("game.start")}`, () =>
      this.startMission(),
    )
    text.setY(-30 - extra / 2)
    const seats = this.seatRow(0, text.y + text.height / 2 + 18)
    const h = text.height + 92 + extra
    const bg = this.add
      .rectangle(0, 0, text.width + 48, h, 0x05_06_0d, 0.72)
      .setStrokeStyle(1, 0x39_d0_ff, 0.6)
    return this.add.container(480, Math.min(top + h / 2, 595 - h / 2), [bg, text, ...seats, btn])
  }

  /** Briefing confirmed: run the sim, fade the briefing and the wave banner. */
  private startMission(): void {
    if (!this.waiting || this.paused || this.ended) return
    const missing = this.missingPads()
    if (missing) {
      // shown in the seat hint line (a toast would cover the banner); cleared by the next seat change
      this.seatHint?.setText(tr("game.needPads", { players: missing })).setColor(UI.warn)
      return
    }
    this.waiting = false
    this.startArmed = false
    this.acc = 0
    if (this.demo < 0) {
      const p = currentPilot()
      const saved = p && loadPilots().find((q) => q.name === p.name)
      if (saved) savePilot(recordStart(saved, levelKey(this.sector, this.wave)))
    }
    const help = this.briefing
    this.tweens.add({ targets: this.hud.banner, alpha: 0, delay: 600, duration: 800 })
    if (!help) return
    this.tweens.add({
      targets: help,
      alpha: 0,
      duration: 400,
      onComplete: () => {
        help.destroy()
        if (this.briefing === help) this.briefing = null
      },
    })
  }

  /** Co-op: players 3, 4 without a gamepad ("P3, P4"; "" = all set). Players 1, 2 have keys. */
  private missingPads(): string {
    const n = this.demo >= 0 ? 0 : this.world.ships.length
    const seats = padSeats.seats.slice(0, n)
    return seats.flatMap((p, i) => (i >= 2 && p === null ? [`P${i + 1}`] : [])).join(", ")
  }

  /** Co-op, every frame: seat editing while waiting / paused, pause on a lost pad, redraw seats. */
  private updateSeats(): void {
    if (this.world.ships.length < 2 || this.demo >= 0) return
    padSeats.edit = this.waiting || this.paused
    const lost = padSeats.takeLost()
    // in the briefing the seat row already shows it
    if (lost !== null && !this.waiting) {
      this.lostPad = lost
      if (!this.paused) this.togglePause()
    }
    if (padSeats.version !== this.seatVersion) this.refreshSeats()
    const ping = padSeats.takePing()
    if (ping !== null) this.flashSeat(ping)
  }

  /** Co-op: highlight the previous / next player (an X on a gamepad takes that seat). */
  private stepSeat(d: number): void {
    const n = this.world.ships.length
    if (n < 2 || this.demo >= 0) return
    padSeats.selected = (padSeats.selected + d + n) % n
    this.refreshSeats()
  }

  /** Feedback for an X press: the player's name pulses. */
  private flashSeat(i: number): void {
    const t = this.seatTexts[i]
    if (!t?.active) return
    this.tweens.killTweensOf(t)
    t.setColor("#ffffff")
    this.tweens.add({
      targets: t,
      scale: 1.25,
      duration: 140,
      yoyo: true,
      repeat: 1,
      onComplete: () => this.refreshSeats(),
    })
  }

  /** Co-op: gamepad status per player (centered on `x`) + the join hint below; [] in 1P. */
  private seatRow(x: number, y: number): GameObjects.Text[] {
    const n = this.world.ships.length
    if (n < 2 || this.demo >= 0) return []
    const font = { fontFamily: UI.font, fontStyle: "bold" }
    this.seatTexts = this.world.ships.map((_, i) =>
      this.add
        .text(x + (i - (n - 1) / 2) * 150, y, "", {
          ...font,
          fontSize: "17px",
          color: PLAYER_COLORS[i],
        })
        .setOrigin(0.5)
        .setPadding(8, 6, 8, 6)
        .setInteractive({ useHandCursor: true })
        .on("pointerup", () => this.stepSeat(i - padSeats.selected)),
    )
    // highlight the player whose pad was lost, else the first one without a gamepad
    const free = padSeats.seats.slice(0, n).indexOf(null)
    padSeats.selected = this.lostPad ?? Math.max(free, 0)
    const hint = this.add
      .text(x, y + 26, "", { fontFamily: UI.font, fontSize: "15px" })
      .setOrigin(0.5)
    this.seatHint = hint
    this.refreshSeats()
    return [...this.seatTexts, hint]
  }

  private refreshSeats(): void {
    this.seatVersion = padSeats.version
    if (this.seatHint?.active) this.seatHint.setText(tr("game.seatHint")).setColor(UI.dim)
    for (const [i, t] of this.seatTexts.entries()) if (t.active) this.styleSeat(t, i)
    // the hint line is a pause menu row: keep its highlight
    if (this.paused) this.pauseHighlight()
  }

  /** One seat label: pad / keyboard / join, the selected player in gold. */
  private styleSeat(t: GameObjects.Text, i: number): void {
    const pad = padSeats.seats[i] !== null
    // players 1, 2 fall back to their keys, players 3, 4 need a pad
    const free = i < 2 ? "game.seatKeys" : "game.seatJoin"
    const sel = i === padSeats.selected
    t.setText(tr(pad ? "game.seatPad" : free, { n: i + 1 }))
      .setAlpha(pad || i < 2 || sel ? 1 : 0.55)
      .setColor(sel ? UI.gold : (PLAYER_COLORS[i] ?? UI.text))
      .setScale(sel ? 1.1 : 1)
  }

  /**
   * Hidden god mode (key G, dev builds only): invulnerable (World.god, DOS godmode) and
   * +$10000000 on activation. It stays on for the next missions (session.godMode).
   */
  private toggleGod(): void {
    if (!import.meta.env.DEV || this.demo >= 0 || this.ended) return
    const w = this.world
    w.god = !w.god
    setGodMode(w.god)
    if (w.god) w.plr.score += 10_000_000
    this.toast(w.god ? "GOD MODE ON  +10000000 CR" : "GOD MODE OFF")
  }

  private toast(msg: string): void {
    const t = this.add
      .text(480, 150, msg, {
        fontFamily: UI.font,
        fontSize: "26px",
        color: UI.gold,
        fontStyle: "bold",
      })
      .setOrigin(0.5)
      .setDepth(D.overlay + 20)
    this.tweens.add({
      targets: t,
      alpha: 0,
      delay: 900,
      duration: 500,
      onComplete: () => t.destroy(),
    })
  }

  /** Segments i with i / segs < value / max are lit; the split runs through the gap above them. */
  private bar(i: number, value: number, max: number): number {
    const b = this.hud.bars[i]
    if (!b) return 0
    const { w, h, segs, step } = HUD_BAR
    const lit = Math.ceil(Math.max(0, Math.min(1, value / max)) * segs)
    const split = Math.round(h - 4 - lit * step)
    b.off.setCrop(0, 0, w, split)
    b.on.setCrop(0, split, w, h - split)
    // an empty phase-shield bar (i 0) is unexplained clutter: show it once one is on board
    const shown = i !== 0 || value > 0
    b.off.setVisible(shown)
    b.on.setVisible(shown)
    return lit
  }

  private updateHud(): void {
    const w = this.world
    const inv = w.inv
    const g = this.hud.g
    g.clear()
    this.bar(0, inv.getAmt(Obj.SUPER_SHIELD), MAX_SHIELD)
    const lit = this.bar(1, inv.getAmt(Obj.ENERGY), MAX_SHIELD)
    // web: a blip when the idle recharge (not a pickup) lights one more shield segment
    if (lit > this.shieldLit && w.recharges !== this.seenRecharges) getAudio().ui("charge")
    this.shieldLit = lit
    this.seenRecharges = w.recharges
    this.hud.score.setText(`${w.plr.score - this.startScore} CR`)
    // refresh on kills only: newly seen enemies would otherwise make the value creep down constantly
    if (w.enemies.killed !== this.shownKills) {
      this.shownKills = w.enemies.killed
      this.hud.killPct.setText(`${tr("game.kills")} ${w.destroyedPct.enemies ?? 0}%`)
    }
    this.updateSpecialIcons()
    // nova bombs + phase shields
    const nova = inv.getAmt(Obj.MEGA_BOMB)
    for (const [i, img] of this.hud.novas.entries()) img.setVisible(i < nova)
    const phase = inv.getTotal(Obj.SUPER_SHIELD)
    for (let i = 0; i < phase; i++)
      g.lineStyle(3, 0x46_e0_ff, 0.95).strokeCircle(64 + i * 22, 22, 7)
    this.drawScanner(g)
    this.hud.warn.setText(this.warning())
    const touch = this.input2.touchMode && this.demo < 0
    this.novaBtn?.setVisible(touch && nova > 0)
    const canSwap = this.specials().length > 1
    for (const i of this.touchIcons) i.setVisible(touch)
    this.touchIcons[0]?.setVisible(touch && canSwap)
    if (touch) this.drawTouchButtons(g)
  }

  /** Special weapon per player (-1 = none). */
  private weapons(): number[] {
    return this.world.ships.map((s) => this.world.plr[s.slot] ?? -1)
  }

  private updateSpecialIcons(): void {
    const sws = this.weapons()
    for (const [i, img] of this.hud.specials.entries()) {
      const sw = sws[i] ?? -1
      img.setVisible(sw >= 0)
      if (sw >= 0) img.setTexture(`pickup-${sw}`)
    }
    this.updateWeaponBar(sws)
  }

  /** Damage scanner (boss integrity); before the boss shows up the boss radar (distance). */
  private drawScanner(g: GameObjects.Graphics): void {
    const dist = bossDistance(this.world)
    this.radarStart = Math.max(this.radarStart, dist)
    if (dist > 0 && this.world.inv.isEquip(Obj.RADAR)) {
      this.topBar(g, 0xff_b0_3a, dist / this.radarStart)
      return
    }
    if (!this.world.inv.isEquip(Obj.DETECT)) return
    const dmg = enemyBaseDamage(this.world)
    if (dmg > 0) this.topBar(g, 0xff_40_50, dmg / 100)
  }

  /** Thin bar along the top edge: above the HUD text, right of the touch pause button. */
  private topBar(g: GameObjects.Graphics, color: number, frac: number): void {
    g.fillStyle(0x05_06_0d, 0.7).fillRoundedRect(80, 4, 800, 6, 3)
    g.fillStyle(color, 0.95).fillRoundedRect(82, 5, 796 * frac, 4, 2)
  }

  private warning(): string {
    return this.world.lowShield ? tr("game.shieldLow") : ""
  }

  private drawTouchButtons(g: GameObjects.Graphics): void {
    if (this.world.inv.getAmt(Obj.MEGA_BOMB) > 0)
      g.lineStyle(2, 0xff_e0_66, 0.5).strokeCircle(890, 270, 44)
    if (this.specials().length > 1) g.lineStyle(2, 0x39_d0_ff, 0.5).strokeCircle(890, 400, 44)
    // auto-fire toggle: icon dims when off
    const on = this.input2.autoFire
    g.lineStyle(2, 0x7d_ff_9a, on ? 0.8 : 0.4).strokeCircle(890, 530, 44)
    this.touchIcons[1]?.setAlpha(on ? 0.95 : 0.4)
    g.lineStyle(2, 0xff_ff_ff, 0.4).strokeRoundedRect(12, 12, 56, 56, 10)
    g.fillStyle(0xff_ff_ff, 0.5).fillRect(29, 26, 7, 28).fillRect(44, 26, 7, 28)
  }

  /**
   * Rebuild the weapon strip when the weapons on board change; flash the name on a switch.
   * Co-op: player 2's pick gets an outer frame, players 3, 4 a bar above it, in their ship tint.
   */
  private updateWeaponBar(sws: number[]): void {
    const list = this.specials()
    const sig = list.map(([, , t]) => t).join()
    const bar = this.weaponBar
    if (sig !== bar.sig) this.rebuildWeaponBar(list, sig)
    const g = this.hud.g
    for (const it of bar.items) {
      const on = sws.map((sw) => sw === it.t)
      for (const o of it.objs) (o as GameObjects.Image).setAlpha(on.includes(true) ? 1 : 0.5)
      for (const [i, sel] of on.entries()) if (sel) this.weaponMark(g, it.x, i)
    }
    this.flashSwitches(sws)
  }

  /** Player `i`'s pick on the weapon strip: frame (P1 inner, P2 outer), bar above (P3, P4). */
  private weaponMark(g: GameObjects.Graphics, x: number, i: number): void {
    const tint = PLAYER_TINTS[i] ?? 0x39_d0_ff
    if (i === 0) g.lineStyle(2, tint, 0.9).strokeRoundedRect(x - 24, 551, 48, 46, 8)
    else if (i === 1) g.lineStyle(2, tint, 0.9).strokeRoundedRect(x - 27, 548, 54, 52, 10)
    else g.fillStyle(tint, 0.9).fillRoundedRect(x - 25, 547 - (i - 1) * 5, 50, 3, 1.5)
  }

  private flashSwitches(sws: number[]): void {
    const coop = sws.length > 1
    for (const [i, sw] of sws.entries()) {
      if (sw === this.lastWeapons[i]) continue
      this.lastWeapons[i] = sw
      this.flashWeapon(sw, coop ? `P${i + 1} ` : "")
    }
  }

  /** Flash a weapon switch at the top center. */
  private flashWeapon(sw: number, prefix: string): void {
    const name = this.hud.weaponName
    this.tweens.killTweensOf(name)
    name.setText(sw >= 0 ? `${prefix}${OBJ_LIB[sw]?.name ?? ""}` : "").setAlpha(1)
    this.tweens.add({ targets: name, alpha: 0, delay: 1200, duration: 500 })
  }

  private rebuildWeaponBar(list: (typeof SPECIAL_KEYS)[number][], sig: string): void {
    const bar = this.weaponBar
    for (const it of bar.items) for (const o of it.objs) o.destroy()
    bar.sig = sig
    bar.items = list.map(([, key, t], i) => {
      const x = 480 + (i - (list.length - 1) / 2) * 52
      const icon = this.add.image(x, 574, `pickup-${t}`).setScale(0.75).setDepth(D.hud)
      const label = this.add
        .text(x + 15, 588, key, {
          fontFamily: UI.mono,
          fontSize: "14px",
          color: "#ffffff",
          fontStyle: "bold",
        })
        .setOrigin(0.5)
        .setDepth(D.hud)
        .setStroke("#05060d", 4)
      return { t, x, objs: [icon, label] }
    })
    if (this.demo < 0) {
      const fixed = this.input2.buttons.filter((b) => !b.id.startsWith("w"))
      const slots = bar.items.map((it) => ({ id: `w${it.t}`, x: it.x, y: 574, r: 26 }))
      this.input2.buttons = [...fixed, ...slots]
    }
  }

  private pauseMove(d: number): void {
    const n = this.pauseItems.length
    if (!(this.paused && n)) return
    this.pauseCursor = (this.pauseCursor + d + n) % n
    this.pauseHighlight()
  }

  /** LEFT/RIGHT: change the selected volume row, else step the special weapon. */
  private pauseLeftRight(d: number): void {
    if (!this.paused) return
    const adjust = this.pauseItems[this.pauseCursor]?.adjust
    if (adjust) adjust(d)
    else this.pauseWeaponStep?.(d)
  }

  private pauseActivate(): void {
    if (this.paused) this.pauseItems[this.pauseCursor]?.fn()
  }

  private pauseHighlight(): void {
    this.pauseItems.forEach(({ t }, i) => {
      const sel = i === this.pauseCursor
      t.setColor(sel ? UI.gold : UI.text).setScale(sel ? 1.08 : 1)
    })
  }

  private togglePause(): void {
    if (this.ended || this.waiting) return
    this.paused = !this.paused
    this.pauseLayer?.destroy()
    this.pauseLayer = null
    this.pauseItems = []
    this.pauseWeaponStep = null
    if (!this.paused) {
      this.input2.ignoreEnterUntilUp()
      this.sound.resumeAll()
      return
    }
    this.sound.pauseAll()
    if (this.briefing) {
      this.tweens.killTweensOf(this.briefing)
      this.briefing.destroy()
      this.briefing = null
    }
    this.tweens.killTweensOf(this.hud.banner)
    this.hud.banner.setAlpha(0)
    const bg = this.add.rectangle(480, 300, 960, 600, 0x00_00_00, 0.6)
    const title = this.add
      .text(480, 110, tr("game.paused"), {
        fontFamily: UI.font,
        fontSize: "48px",
        color: "#ffffff",
        fontStyle: "bold",
      })
      .setOrigin(0.5)
    const mk = (y: number, label: string, fn: () => void) => {
      const t = this.add
        .text(480, y, label, {
          fontFamily: UI.font,
          fontSize: "26px",
          color: UI.text,
        })
        .setOrigin(0.5)
        .setPadding(24, 8, 24, 8)
        .setInteractive({ useHandCursor: true })
      t.on("pointerup", fn)
      this.pauseItems.push({ t, fn })
      return t
    }
    const items: GameObjects.Text[] = [
      mk(0, tr("game.resume"), () => this.togglePause()),
      this.pauseVolume("music"),
      this.pauseVolume("sfx"),
    ]
    // iPhone (no Fullscreen API): an install hint instead, like the menu entry
    if (this.scale.fullscreen.available) {
      const fsLabel = () =>
        tr("game.fullscreenLabel", { state: tr(this.scale.isFullscreen ? "on" : "off") })
      const fs = mk(0, fsLabel(), () => {
        toggleFullscreen(this)
        this.time.delayedCall(300, () => fs.active && fs.setText(fsLabel()))
      })
      items.push(fs)
    } else if (fullscreenNeedsInstall(this))
      items.push(mk(0, tr("game.fullscreenInstall"), () => undefined))
    items.push(mk(0, tr("game.abort"), () => this.end("abort")))
    items.forEach((t, i) => {
      t.setY(160 + i * 46)
    })
    this.pauseCursor = 0
    this.pauseHighlight()
    const extras = this.pauseWeapons(160 + items.length * 46)
    const seats = this.seatRow(480, 512)
    // LEFT/RIGHT step the volume / weapon, so the seat choice is a row of its own
    if (seats.length && this.seatHint)
      this.pauseItems.push({
        t: this.seatHint,
        fn: () => undefined,
        adjust: (d) => this.stepSeat(d),
      })
    const lost = this.lostPad === null ? [] : [this.lostMessage(this.lostPad)]
    this.lostPad = null
    const hint = this.add
      .text(480, 575, this.isTouch() ? "" : tr("game.pauseHint"), {
        fontFamily: UI.font,
        fontSize: "16px",
        color: UI.dim,
      })
      .setOrigin(0.5)
    this.pauseLayer = this.add
      .container(0, 0, [bg, title, ...items, ...extras, ...seats, ...lost, hint])
      .setDepth(D.overlay + 10)
    this.pauseLayer.setScrollFactor(0)
  }

  /** Pause menu: which player's gamepad was disconnected (the seat row shows when it is back). */
  private lostMessage(player: number): GameObjects.Text {
    return this.add
      .text(480, 60, tr("game.padLost", { n: player + 1 }), {
        fontFamily: UI.font,
        fontSize: "20px",
        color: UI.warn,
        fontStyle: "bold",
      })
      .setOrigin(0.5)
  }

  /** Pause menu volume row: tap cycles, LEFT/RIGHT step (like the start screen options). */
  private pauseVolume(kind: "music" | "sfx"): GameObjects.Text {
    const label = () =>
      `${tr(kind === "music" ? "menu.music" : "menu.sfx")}: ${pctLabel(loadSettings()[kind])}`
    const set = (d: number) => {
      changeVolume(kind, d)
      t.setText(label())
    }
    const t = this.add
      .text(480, 0, label(), { fontFamily: UI.font, fontSize: "26px", color: UI.text })
      .setOrigin(0.5)
      .setPadding(24, 8, 24, 8)
      .setInteractive({ useHandCursor: true })
    t.on("pointerup", () => set(0))
    this.pauseItems.push({ t, fn: () => set(0), adjust: set })
    return t
  }

  /** Pause menu: tappable icons of the special weapons on board (the current one is framed). */
  private pauseWeapons(y: number): GameObjects.GameObject[] {
    const list = this.specials()
    if (!list.length) return []
    let cur = this.world.plr.sweapon
    const out: GameObjects.GameObject[] = [
      this.add
        .text(480, y, tr("game.specialWeapon"), {
          fontFamily: UI.font,
          fontSize: "16px",
          color: UI.dim,
        })
        .setOrigin(0.5),
    ]
    const frames: [number, GameObjects.Rectangle][] = []
    const name = this.add
      .text(480, y + 84, "", { fontFamily: UI.font, fontSize: "18px", color: UI.gold })
      .setOrigin(0.5)
    const pick = (t: ObjType) => {
      this.input2.selectWeapon(t)
      cur = t
      for (const [ft, fr] of frames) fr.setStrokeStyle(3, 0x39_d0_ff, ft === cur ? 1 : 0)
      name.setText(OBJ_LIB[t]?.name ?? "")
    }
    this.pauseWeaponStep = (d) => {
      const i = list.findIndex(([, , t]) => t === cur)
      const next = list[(i + d + list.length) % list.length]
      if (next) pick(next[2])
    }
    for (const [i, [, key, t]] of list.entries()) {
      const x = 480 + (i - (list.length - 1) / 2) * 76
      const frame = this.add
        .rectangle(x, y + 46, 68, 68, 0x10_18_2a)
        .setStrokeStyle(3, 0x39_d0_ff, t === cur ? 1 : 0)
        .setInteractive({ useHandCursor: true })
      frame.on("pointerup", () => pick(t))
      frames.push([t, frame])
      const icon = this.add.image(x, y + 42, `pickup-${t}`)
      const label = this.add
        .text(x, y + 68, key, { fontFamily: UI.mono, fontSize: "14px", color: "#ffffff" })
        .setOrigin(0.5)
      out.push(frame, icon, label)
    }
    name.setText(cur >= 0 ? (OBJ_LIB[cur]?.name ?? "") : "")
    out.push(name)
    return out
  }

  private finishDemo(): void {
    if (this.ended) return
    this.ended = true
    this.scene.start("Menu")
  }

  /** Banner text and scene switch after a wave (also plays the death jingle / stores the pilot). */
  private endTarget(
    { pilot, outcome }: ReturnType<typeof afterWave>,
    result: WaveResult,
    replay: boolean,
    payout: number,
  ): { text: string; next: () => void } {
    const sim = this.sector === "train"
    const cr = payout > 0 ? ` +${payout} CR` : ""
    if (outcome === "death") {
      getAudio().playSong(this, "rap5", false)
      // count the death against the last save (the flight's own score/loadout is discarded,
      // half the credits earned this run are kept)
      const saved = loadPilots().find((q) => q.name === pilot.name)
      if (saved)
        savePilot({
          ...recordFail(saved, levelKey(this.sector, this.wave)),
          score: saved.score + payout,
        })
      reloadPilot()
      return {
        text: tr(sim ? "game.simFailed" : "game.shipDestroyed"),
        next: () =>
          this.scene.start("Hangar", {
            message: `${tr(sim ? "game.simFailedMsg" : "game.shipDestroyedMsg")}${cr}`,
            earned: payout,
          }),
      }
    }
    // web change: an abort also restores the saved loadout (weapons lost in flight come back),
    // but keeps half the credits earned this run
    if (result === "abort") {
      const saved = loadPilots().find((q) => q.name === pilot.name)
      if (saved && payout > 0) savePilot({ ...saved, score: saved.score + payout })
      reloadPilot()
    } else {
      setPilot(pilot)
      getAudio().playSong(this, "fanfare", false)
    }
    if (outcome === "landing") return this.landingTarget(sim, result, replay, payout)
    const training = outcome === "trainingComplete"
    const message = training ? tr("game.trainingCompleteMsg") : tr("game.sectorSecuredMsg")
    return {
      text: training
        ? tr("game.trainingComplete")
        : tr("game.sectorSecured", { sector: tr(SECTOR_TITLE[this.sector]) }),
      next: () => this.scene.start("Hangar", { message, earned: payout }),
    }
  }

  private landingTarget(
    sim: boolean,
    result: WaveResult,
    replay: boolean,
    payout: number,
  ): { text: string; next: () => void } {
    const aborted = result === "abort"
    const payoutStr = payout > 0 ? ` +${payout} CR` : ""
    const doneKey = replay ? "game.waveReplayed" : "game.waveComplete"
    const message = aborted
      ? `${tr("game.aborted")}${payoutStr}`
      : tr(doneKey, { n: this.wave + 1, cr: payout })
    const data: HangarData = { message, earned: payout }
    const completeText = tr(sim ? "game.simComplete" : "game.waveCompleteTitle")
    return {
      text: aborted ? tr("game.missionAborted") : completeText,
      next: () => this.scene.start("Hangar", data),
    }
  }

  private end(forced?: WaveResult): void {
    if (this.ended) return
    this.ended = true
    this.sound.resumeAll()
    getAudio().stopAll()
    if (this.demo >= 0) {
      this.time.delayedCall(800, () => this.scene.start("Menu"))
      return
    }
    const result: WaveResult = forced ?? (this.world.dead ? "dead" : "complete")
    const p = currentPilot()
    if (!p) return
    // web change: a completed wave refills the shield to at least 50%
    if (result === "complete") refillShield(this.lo.inv)
    const pct = this.world.destroyedPct
    // web change: a completed wave with every enemy destroyed pays +25% of the credits earned
    const bonus =
      result === "complete" && pct.enemies === 100
        ? Math.floor((this.lo.plr.score - this.startScore) * 0.25)
        : 0
    this.lo.plr.score += bonus
    const earned = this.lo.plr.score - this.startScore
    // web change: a death or abort still keeps half the credits earned in flight
    const payout = result === "complete" ? earned : Math.floor(earned / 2)
    const replay = isReplay(p, this.sector, this.wave)
    const after = afterWave(
      withLoadout(p, this.lo),
      result,
      this.sector,
      this.wave,
      earned,
      pct.enemies ?? undefined,
    )
    const { text, next } = this.endTarget(after, result, replay, payout)
    if (result === "complete") {
      this.showResults(text, after, { earned, bonus }, next)
      return
    }
    // mission failed: the report too (with the half payout kept), after the explosion
    if (after.outcome === "death") {
      this.time.delayedCall(1500, () =>
        this.showResults(text, after, { earned: payout, bonus }, next),
      )
      return
    }
    const t = glowText(this, 480, 280, text, 52, 24).setDepth(D.overlay).setAlpha(0)
    this.tweens.add({ targets: t, alpha: 1, duration: 500 })
    this.cameras.main.fadeOut(2600, 0, 0, 0)
    this.time.delayedCall(2800, next)
  }

  /**
   * Mission report rows (label + one value per ship); co-op adds the credits each pilot earned,
   * scaled to the `payout` (half on a death, +bonus on 100% kills; P1 takes the rounding).
   */
  private reportRows(payout: number): ReportRow[] {
    const w = this.world
    const ss = w.ships.map((sh) => sh.stats)
    const pctRow = (label: string, pct: (number | null)[], low = false): ReportRow => ({
      label,
      vals: pct.map((p) => (p === null ? "-" : `${p}%`)),
      nums: pct,
      bar: true,
      low,
    })
    const share = (n: number, of: number) => (of ? Math.floor((n * 100) / of) : null)
    const rows: ReportRow[] = [
      pctRow(
        tr("game.repDamage"),
        ss.map((st) => Math.round((st.damage * 100) / MAX_SHIELD)),
        true,
      ),
      pctRow(
        tr("game.repEnemies"),
        ss.map((st) => share(st.kills, w.enemies.seen)),
      ),
      pctRow(
        tr("game.repBuildings"),
        ss.map((st) => share(st.buildings, w.tiles.structs)),
      ),
    ]
    if (ss.length > 1) {
      // payout split by earned credits; rounding leftovers go to player 1
      const total = ss.reduce((n, st) => n + st.credits, 0)
      const shares = ss.map((st) => (total ? Math.floor((st.credits * payout) / total) : 0))
      shares[0] = payout - shares.slice(1).reduce((a, b) => a + b, 0)
      // plain numbers: "CR" would run into the medal
      rows.push({ label: tr("game.repCredits"), vals: shares.map(String), nums: shares })
    }
    return rows
  }

  /** Bar under a report percentage (capped at 100%) and, in co-op, the player's medal text. */
  private reportBar(g: GameObjects.Graphics, x: number, y: number, row: ReportRow, i: number) {
    const p = row.nums?.[i]
    if (p === undefined || p === null) return []
    if (row.bar) {
      const fill = row.low ? 0xff_6b_5a : 0x39_d0_ff
      g.fillStyle(0x39_d0_ff, 0.18).fillRect(x - 35, y + 11, 70, 4)
      g.fillStyle(fill, 0.9).fillRect(x - 35, y + 11, (70 * Math.min(p, 100)) / 100, 4)
    }
    if (!row.nums || row.nums.length < 2) return []
    // medal: 1 + players strictly better (ties share a rank); damage: lower is better
    const better = row.nums.filter((q) => q !== null && (row.low ? q < p : q > p)).length
    const mx = x + 40
    g.fillStyle(MEDAL_COLORS[better] ?? 0x6a_72_80, 1).fillCircle(mx, y, 9)
    g.lineStyle(1.5, 0xff_ff_ff, 0.5).strokeCircle(mx, y, 9)
    const t = this.add.text(mx, y, `${better + 1}`, {
      fontFamily: UI.font,
      fontSize: "13px",
      color: "#10131c",
      fontStyle: "bold",
    })
    return [t.setOrigin(0.5)]
  }

  /** Completed or failed wave: mission report (per player in co-op) and the level's top 10 (this run in gold), then Continue. */
  private showResults(
    title: string,
    { pilot, rank, outcome }: ReturnType<typeof afterWave>,
    { earned, bonus }: { earned: number; bonus: number },
    next: () => void,
  ): void {
    const failed = outcome === "death"
    const st = pilot.stats?.[levelKey(this.sector, this.wave)]
    const top = st?.top ?? []
    const txt = (ty: number, s: string, size: number, color: string, font = UI.font, x = 0) =>
      this.add.text(x, ty, s, { fontFamily: font, fontSize: `${size}px`, color }).setOrigin(0.5)
    const rankStr = rankSuffix(rank, top.length)
    const bonusStr = bonus ? `  ·  ${tr("game.killBonus", { cr: bonus })}` : ""
    // report table: label column + one value column per ship (co-op: colored player header row)
    const rows = this.reportRows(earned)
    const coop = this.world.ships.length > 1
    const cols = REPORT_COLS[this.world.ships.length - 1] ?? [160]
    const rowH = 27
    const tableH = (rows.length + (coop ? 1 : 0)) * rowH
    const h = 462 + tableH
    const top0 = -h / 2
    let y = top0 + 128
    const bars = this.add.graphics()
    const table: GameObjects.GameObject[] = [bars]
    if (coop) {
      for (const [i, x] of cols.entries()) {
        const c = PLAYER_COLORS[i] as string
        table.push(txt(y, reportHead(i, cols.length), 18, c, UI.font, x).setFontStyle("bold"))
      }
      y += rowH
    }
    for (const row of rows) {
      table.push(txt(y, row.label, 18, UI.text, UI.font, -250).setOrigin(0, 0.5))
      for (const [i, x] of cols.entries())
        table.push(
          txt(y - 2, row.vals[i] ?? "", 18, UI.text, UI.mono, x),
          ...this.reportBar(bars, x, y, row, i),
        )
      y += rowH
    }
    y += 16
    const items: GameObjects.GameObject[] = [
      this.add.rectangle(0, 0, 640, h, 0x05_06_0d, 0.82).setStrokeStyle(1, 0x39_d0_ff, 0.6),
      glowText(this, 0, top0 + 50, title, 44, 24, { glow: failed ? UI.warn : UI.accent }),
      txt(top0 + 96, `+${earned} CR${bonusStr}${rankStr}`, 24, UI.gold),
      ...table,
      txt(y, topHeader(st, this.wave), 19, UI.accent, UI.mono),
      ...top.map((r, i) =>
        txt(y + 26 + i * 21, topRunLine(i, r), 18, rank === i + 1 ? UI.gold : UI.text, UI.mono),
      ),
    ]
    // a failed run never enters the top 10
    if (rank === null && !failed)
      items.push(txt(y + 30 + top.length * 21, tr("game.notTop"), 18, UI.warn))
    let done = false
    const go = () => {
      if (done) return
      done = true
      this.cameras.main.fadeOut(400, 0, 0, 0)
      this.time.delayedCall(450, next)
    }
    items.push(this.pillButton(h / 2 - 42, tr("game.continue"), go))
    // continue on keyup of a key pressed now: a key still held from the fight must not skip this
    let armed = false
    for (const k of ["ENTER", "SPACE"]) {
      this.input.keyboard?.on(`keydown-${k}`, () => {
        armed = true
      })
      this.input.keyboard?.on(`keyup-${k}`, () => armed && go())
    }
    const panel = this.add.container(480, 300, items).setDepth(D.overlay).setAlpha(0)
    this.tweens.add({ targets: panel, alpha: 1, duration: 500 })
  }
}
