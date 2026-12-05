// Gamepad (web addition): the standard mapping is turned into the keyboard events every scene
// already handles, so menus and flight need no gamepad code of their own.
// 1 player (and menus): every pad plays P1: D-pad / left stick = arrows, A = Enter, B = Esc,
// X = Space, Start = P, LB = Alt, RB = Shift.
// Co-op: a pad plays the player whose seat it holds (`PadSeats`). A free pad sends nothing. In the
// briefing / pause menu (`edit`) the scene highlights a player (`selected`) and X on any pad takes
// that seat (swapping with the pad there). Seat 2 sends the P2 keys (WASD, A = Tab, LB = Q, RB = E);
// seats 3, 4 only B, X, Start (`GameInput` reads the rest via `seatButtons`). Seats last for the
// session (pad indexes are stable while connected; identical pads have no stable id to save).

type Key = [string, number]

/** pads 3, 4: the keys every player shares (pause, auto-fire) */
const SHARED: Record<number, Key> = { 1: ["Escape", 27], 2: [" ", 32], 9: ["p", 80] }

/** standard-mapping button index -> key, per player seat */
const PADS: Record<number, Key>[] = [
  {
    0: ["Enter", 13],
    1: ["Escape", 27],
    2: [" ", 32],
    4: ["Alt", 18],
    5: ["Shift", 16],
    9: ["p", 80],
    12: ["ArrowUp", 38],
    13: ["ArrowDown", 40],
    14: ["ArrowLeft", 37],
    15: ["ArrowRight", 39],
  },
  {
    0: ["Tab", 9],
    1: ["Escape", 27],
    2: [" ", 32],
    4: ["q", 81],
    5: ["e", 69],
    9: ["p", 80],
    12: ["w", 87],
    13: ["s", 83],
    14: ["a", 65],
    15: ["d", 68],
  },
  SHARED,
  SHARED,
]

const STICK = 0.5
const BTN_X = 2

type Pad = Pick<Gamepad, "buttons" | "axes" | "index"> & {
  vibrationActuator?: GamepadHapticActuator | null
}

function send(type: "keydown" | "keyup", [key, keyCode]: Key): void {
  const e = new KeyboardEvent(type, { key, bubbles: true })
  // Phaser reads the deprecated keyCode, which KeyboardEventInit can't set
  Object.defineProperty(e, "keyCode", { get: () => keyCode })
  Object.defineProperty(e, "which", { get: () => keyCode })
  globalThis.dispatchEvent(e)
}

/** Short rumble so a player feels which pad just joined / moved. */
function rumble(pad: Pad): void {
  pad.vibrationActuator
    ?.playEffect?.("dual-rumble", { duration: 120, strongMagnitude: 0.5, weakMagnitude: 0.5 })
    .catch(() => undefined)
}

/** Pressed buttons of one gamepad snapshot (buttons and stick as D-pad indexes). */
export function padButtons(pad: Pick<Gamepad, "buttons" | "axes">): Set<number> {
  const down = new Set<number>()
  for (const [i, b] of pad.buttons.entries()) if (b.pressed) down.add(i)
  const [x = 0, y = 0] = pad.axes
  if (y < -STICK) down.add(12)
  if (y > STICK) down.add(13)
  if (x < -STICK) down.add(14)
  if (x > STICK) down.add(15)
  return down
}

/** Co-op seats: which pad (browser `Gamepad.index`) plays which player. */
export class PadSeats {
  /** pad index per player seat (kept for the session; only the first `players` count) */
  readonly seats: (number | null)[] = PADS.map(() => null)
  /** players in the running mission (1 = menus / single player: every pad plays P1) */
  players = 1
  /** briefing / pause menu: X on a pad takes the `selected` seat */
  edit = false
  /** player highlighted by the scene (0-based), taken by the next X while `edit` */
  selected = 0
  /** bumps on every seat change (the scene redraws its seat row) */
  version = 0
  /** player whose pad was disconnected (`takeLost`) */
  private lost: number | null = null
  /** player who just got a pad (`takePing`) */
  private pinged: number | null = null
  private readonly prev = new Map<number, Set<number>>()
  /** buttons of every pad this frame, read before any seat changes */
  private now = new Map<number, Set<number>>()
  /** per pad: buttons held at a join / seat change, ignored until released */
  private readonly muted = new Map<number, Set<number>>()

  /** Seat (0-based player) of a pad, -1 = none. */
  seatOf(index: number): number {
    const s = this.seats.indexOf(index)
    return s < this.players ? s : -1
  }

  /** Pad disconnected: its seat becomes free (A on any free pad takes it again). */
  release(index: number): void {
    const s = this.seatOf(index)
    if (s >= 0 && this.players > 1) this.lost = s
    this.unseat(index)
    this.prev.delete(index)
    this.muted.delete(index)
    this.version++
  }

  /** Player whose pad was lost since the last call (null = none). */
  takeLost(): number | null {
    const l = this.lost
    this.lost = null
    return l
  }

  /** Player whose seat an X press just took since the last call (null = none). */
  takePing(): number | null {
    const p = this.pinged
    this.pinged = null
    return p
  }

  /** Keys held this frame by all pads; new presses join / move seats. */
  update(pads: readonly (Pad | null)[]): Map<string, Key> {
    const keys = new Map<string, Key>()
    this.now = new Map(pads.flatMap((p) => (p ? [[p.index, padButtons(p)] as const] : [])))
    for (const pad of pads) if (pad) this.padKeys(pad, keys)
    return keys
  }

  /** Add one pad's held keys (muted buttons skipped) to `keys`. */
  private padKeys(pad: Pad, keys: Map<string, Key>): void {
    const down = this.now.get(pad.index) ?? padButtons(pad)
    const was = this.prev.get(pad.index) ?? new Set()
    this.prev.set(pad.index, down)
    const table = this.tableOf(pad, (b) => down.has(b) && !was.has(b), down)
    const muted = this.muted.get(pad.index) ?? new Set()
    for (const b of muted) if (!down.has(b)) muted.delete(b)
    for (const b of down) {
      const k = table?.[b]
      if (k && !muted.has(b)) keys.set(k[0], k)
    }
  }

  /** Key table of a pad this frame (null = free pad); X while editing takes the selected seat. */
  private tableOf(pad: Pad, pressed: (b: number) => boolean, down: Set<number>) {
    if (this.players < 2) return PADS[0]
    if (this.edit && pressed(BTN_X)) this.take(pad, down)
    return PADS[this.seatOf(pad.index)] ?? null
  }

  /** The pad takes the selected seat; the pad there moves to the pad's old seat (or is freed). */
  private take(pad: Pad, down: Set<number>): void {
    const to = this.selected
    if (to < 0 || to >= this.players) return
    const old = this.seatOf(pad.index)
    const other = this.seats[to] ?? null
    this.unseat(pad.index)
    this.seats[to] = pad.index
    if (old >= 0 && other !== null && other !== pad.index) {
      this.seats[old] = other
      // the displaced pad's held buttons (this frame's, it may not be processed yet) would act for its new player
      this.muted.set(other, new Set(this.now.get(other) ?? this.prev.get(other)))
    }
    this.pinged = to
    // next X goes to the next player still without a pad
    const next = this.seats.slice(0, this.players).indexOf(null)
    if (next >= 0) this.selected = next
    // the held X is muted: no Space (it would start the mission)
    this.changed(pad, down)
  }

  /** `down` without the buttons muted since a join / seat change. */
  unmuted(index: number, down: Set<number>): Set<number> {
    const muted = this.muted.get(index)
    return muted ? new Set([...down].filter((b) => !muted.has(b))) : down
  }

  /** Clear every seat of a pad (also seats beyond `players` from a bigger team). */
  private unseat(index: number): void {
    this.seats.forEach((p, i) => {
      if (p === index) this.seats[i] = null
    })
  }

  private changed(pad: Pad, down: Set<number>): void {
    this.muted.set(pad.index, new Set(down))
    this.version++
    rumble(pad)
  }
}

/** The session's seats (`Game` sets `players` / `edit`, `GameInput` reads seats 3, 4). */
export const padSeats = new PadSeats()

/** Pressed buttons of player `n`'s pad (0-based; empty if its seat is free). */
export function seatButtons(n: number): Set<number> {
  const index = padSeats.seats[n]
  if (index === null || index === undefined || typeof navigator.getGamepads !== "function")
    return new Set()
  const pad = navigator.getGamepads()[index]
  return pad ? padSeats.unmuted(index, padButtons(pad)) : new Set()
}

/** Poll the connected gamepads every animation frame (only while one is connected). */
export function initGamepad(): void {
  if (typeof navigator.getGamepads !== "function") return
  let held = new Map<string, Key>()
  let running = false
  const poll = () => {
    const pads = navigator.getGamepads()
    const now = padSeats.update(pads)
    for (const [name, k] of now) if (!held.has(name)) send("keydown", k)
    for (const [name, k] of held) if (!now.has(name)) send("keyup", k)
    held = now
    running = pads.some((p) => p !== null)
    if (running || held.size) requestAnimationFrame(poll)
  }
  globalThis.addEventListener("gamepadconnected", () => {
    if (!running) requestAnimationFrame(poll)
    running = true
  })
  globalThis.addEventListener("gamepaddisconnected", (e) => padSeats.release(e.gamepad.index))
}
