import { expect, it } from "vitest"
import { PadSeats } from "./gamepad.ts"

const pad = (index: number, pressed: number[] = [], axes: number[] = [0, 0]) =>
  ({
    index,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
    axes,
  }) as unknown as Gamepad
const names = (m: Map<string, unknown>) => [...m.keys()].sort()
const [A, LB, RB, B] = [0, 4, 5, 1]

it("1 player: every pad plays P1 (buttons and the left stick)", () => {
  const s = new PadSeats()
  // A (Enter) and stick right; Y (3) is unmapped, small y is the dead zone
  expect(names(s.update([pad(0, [A, 3], [0.9, -0.2])]))).toEqual(["ArrowRight", "Enter"])
  expect(names(s.update([pad(0), null, pad(2, [B])]))).toEqual(["Escape"])
})

it("co-op: a free pad sends nothing; A takes the lowest free seat, its held A is not a key", () => {
  const s = new PadSeats()
  s.players = 2
  expect(names(s.update([pad(0, [B])]))).toEqual([])
  expect(names(s.update([pad(0, [A]), null, pad(2)]))).toEqual([])
  expect(names(s.update([pad(0, [A]), null, pad(2, [A])]))).toEqual([])
  expect(s.seats.slice(0, 2)).toEqual([0, 2])
  // released and pressed again: now the seat's key (P2 nova = Tab)
  s.update([pad(0), null, pad(2)])
  expect(names(s.update([pad(0), null, pad(2, [A, 14])]))).toEqual(["Tab", "a"])
  // all seats taken: a third pad stays out
  s.update([pad(0), pad(1, [A]), pad(2)])
  expect(s.seats.slice(0, 2)).toEqual([0, 2])
})

it("co-op: LB/RB move a pad between players only while editing (briefing / pause)", () => {
  const s = new PadSeats()
  s.players = 4
  s.update([pad(0, [A])])
  s.update([pad(0)])
  expect(names(s.update([pad(0, [RB])]))).toEqual(["Shift"])
  expect(s.seats[0]).toBe(0)
  s.update([pad(0)])
  s.edit = true
  const v = s.version
  s.update([pad(0, [LB])])
  // P1 -> P4 (wraps), swapping with the empty seat
  expect([s.seats[0], s.seats[3], s.version]).toEqual([null, 0, v + 1])
  // seats 3, 4 send only the shared keys
  s.update([pad(0)])
  expect(names(s.update([pad(0, [A, B, 2, 9, 12])]))).toEqual([" ", "Escape", "p"])
})

it("co-op: a disconnected pad frees its seat once (lost), A on any pad takes it back", () => {
  const s = new PadSeats()
  s.players = 2
  s.update([pad(0, [A]), pad(1)])
  s.update([pad(0), pad(1, [A])])
  s.release(0)
  expect([s.seats[0], s.takeLost(), s.takeLost()]).toEqual([null, 0, null])
  s.update([null, pad(1), pad(3, [A])])
  expect(s.seats.slice(0, 2)).toEqual([3, 1])
})

it("menus (1 player) keep the seats and report no lost pad", () => {
  const s = new PadSeats()
  s.players = 3
  s.update([pad(0, [A])])
  s.players = 1
  s.release(5)
  expect([s.seats[0], s.takeLost()]).toEqual([0, null])
})

it("co-op: a swap mutes the held buttons of both pads until released", () => {
  const s = new PadSeats()
  s.players = 2
  s.update([pad(0, [A]), pad(1)])
  s.update([pad(0), pad(1, [A])])
  s.update([pad(0), pad(1)])
  s.edit = true
  // pad 1 holds right while pad 0 swaps: neither sends its held buttons as the new player
  s.update([pad(0), pad(1, [15])])
  expect(names(s.update([pad(0, [RB]), pad(1, [15])]))).toEqual([])
  expect(s.seats.slice(0, 2)).toEqual([1, 0])
  expect([...s.unmuted(0, new Set([RB, A]))]).toEqual([A])
  s.update([pad(0), pad(1)])
  s.edit = false
  expect(names(s.update([pad(0, [RB]), pad(1, [15])]))).toEqual(["ArrowRight", "e"])
})
