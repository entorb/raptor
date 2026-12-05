import { expect, it } from "vitest"
import { PadSeats } from "./gamepad.ts"

const pad = (index: number, pressed: number[] = [], axes: number[] = [0, 0]) =>
  ({
    index,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
    axes,
  }) as unknown as Gamepad
const names = (m: Map<string, unknown>) => [...m.keys()].sort()
const [A, B, X] = [0, 1, 2]

it("1 player: every pad plays P1 (buttons and the left stick)", () => {
  const s = new PadSeats()
  // A (Enter) and stick right; Y (3) is unmapped, small y is the dead zone
  expect(names(s.update([pad(0, [A, 3], [0.9, -0.2])]))).toEqual(["ArrowRight", "Enter"])
  expect(names(s.update([pad(0), null, pad(2, [B])]))).toEqual(["Escape"])
})

it("co-op: a free pad sends nothing; X while editing takes the selected seat, X held is no key", () => {
  const s = new PadSeats()
  s.players = 2
  expect(names(s.update([pad(0, [X])]))).toEqual([])
  expect(s.seats.slice(0, 2)).toEqual([null, null])
  s.update([pad(0)])
  s.edit = true
  s.selected = 1
  expect(names(s.update([pad(0, [X]), null, pad(2)]))).toEqual([])
  // highlight jumped to the next player without a pad; the taken seat pings once
  expect([s.seats[1], s.selected, s.takePing(), s.takePing()]).toEqual([0, 0, 1, null])
  expect(names(s.update([pad(0, [X]), null, pad(2, [X])]))).toEqual([])
  expect(s.seats.slice(0, 2)).toEqual([2, 0])
  // released and pressed again outside editing: the seat's keys (P2 nova = Tab, X = Space)
  s.update([pad(0), null, pad(2)])
  s.edit = false
  expect(names(s.update([pad(0, [A, 14, X]), null, pad(2)]))).toEqual([" ", "Tab", "a"])
})

it("co-op: X on a seated pad swaps with the selected player; seats 3, 4 send shared keys", () => {
  const s = new PadSeats()
  s.players = 4
  s.edit = true
  s.update([pad(0, [X]), pad(1)])
  s.update([pad(0), pad(1, [X])])
  expect(s.seats).toEqual([0, 1, null, null])
  s.update([pad(0), pad(1)])
  s.selected = 1
  s.update([pad(0, [X]), pad(1)])
  expect([s.seats[0], s.seats[1], s.takePing()]).toEqual([1, 0, 1])
  // to a free seat: its old seat becomes free
  s.update([pad(0), pad(1)])
  s.selected = 3
  s.update([pad(0, [X]), pad(1)])
  expect(s.seats).toEqual([1, null, null, 0])
  s.update([pad(0), pad(1)])
  s.edit = false
  expect(names(s.update([pad(0, [A, B, X, 9, 12])]))).toEqual([" ", "Escape", "p"])
})

it("co-op: a disconnected pad frees its seat once (lost), X on any pad takes it back", () => {
  const s = new PadSeats()
  s.players = 2
  s.edit = true
  s.update([pad(0, [X]), pad(1)])
  s.update([pad(0), pad(1, [X])])
  s.release(0)
  expect([s.seats[0], s.takeLost(), s.takeLost()]).toEqual([null, 0, null])
  s.selected = 0
  s.update([null, pad(1), pad(3, [X])])
  expect(s.seats.slice(0, 2)).toEqual([3, 1])
})

it("menus (1 player) keep the seats and report no lost pad", () => {
  const s = new PadSeats()
  s.players = 3
  s.edit = true
  s.update([pad(0, [X])])
  s.players = 1
  s.release(5)
  expect([s.seats[0], s.takeLost()]).toEqual([0, null])
})

it("co-op: a swap mutes the held buttons of both pads until released", () => {
  const s = new PadSeats()
  s.players = 2
  s.edit = true
  s.update([pad(0, [X]), pad(1)])
  s.update([pad(0), pad(1, [X])])
  s.update([pad(0), pad(1)])
  // pad 1 holds right while pad 0 swaps: neither sends its held buttons as the new player
  s.update([pad(0), pad(1, [15])])
  s.selected = 1
  expect(names(s.update([pad(0, [X]), pad(1, [15])]))).toEqual([])
  expect(s.seats.slice(0, 2)).toEqual([1, 0])
  expect([...s.unmuted(0, new Set([X, A]))]).toEqual([A])
  s.update([pad(0), pad(1)])
  s.edit = false
  expect(names(s.update([pad(0, [X]), pad(1, [15])]))).toEqual([" ", "ArrowRight"])
})

it("co-op: a swap mutes a button the displaced pad presses in the same frame", () => {
  const s = new PadSeats()
  s.players = 2
  s.edit = true
  s.update([pad(0, [X]), pad(1)])
  s.update([pad(0), pad(1, [X])])
  s.update([pad(0), pad(1)])
  // pad 0 (P1) takes P2 while pad 1 newly presses A: pad 1 moves to P1, A must not send Enter
  s.selected = 1
  expect(names(s.update([pad(0, [X]), pad(1, [A])]))).toEqual([])
  expect(s.seats.slice(0, 2)).toEqual([1, 0])
  expect(names(s.update([pad(0), pad(1, [A])]))).toEqual([])
})
