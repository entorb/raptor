// entorb.net web-stats client, shared verbatim by all entorb.net apps (see /code/entorb.net-lib.md).
// Origin must be whitelisted in entorb.net/html/web-stats-json.php, else the server ignores it.
const STATS_URL = "https://entorb.net/web-stats-json.php"
const PENDING_KEY = "raptor-stats-pending"
const TIMEOUT_MS = 5000

export interface StatsData {
  accesscounts: number
  accesscounts7: number
  firstaccess: string // 2023-11-03
}

// writes only on the live site: dev server, preview, localhost E2E and mirrors must not spoil the counter
const onProd = (): boolean => globalThis.location?.hostname === "entorb.net"
// offline: skip fetch, so mobile OS does not prompt for wifi
const offline = (): boolean => globalThis.navigator?.onLine === false
const url = (origin: string, action: "read" | "write"): string =>
  `${STATS_URL}?${new URLSearchParams({ origin, action })}`

export function parseStats(data: unknown): StatsData | null {
  if (typeof data !== "object" || data === null) return null
  const { accesscounts, accesscounts7, firstaccess } = data as Record<string, unknown>
  if (!(Number.isFinite(accesscounts) && Number.isFinite(accesscounts7))) return null
  return {
    accesscounts: accesscounts as number,
    accesscounts7: accesscounts7 as number,
    firstaccess: typeof firstaccess === "string" ? firstaccess : "",
  }
}

export async function statsRead(origin: string): Promise<StatsData | null> {
  if (offline()) return null
  try {
    const response = await globalThis.fetch(url(origin, "read"), {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok ? parseStats(await response.json()) : null
  } catch {
    return null
  }
}

async function send(origin: string): Promise<boolean> {
  if (offline()) return false
  try {
    // keepalive: the write survives closing the page right after starting
    const response = await globalThis.fetch(url(origin, "write"), {
      keepalive: true,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok
  } catch {
    return false
  }
}

export function parsePending(raw: string | null): Record<string, number> {
  try {
    const data: unknown = JSON.parse(raw ?? "{}")
    if (typeof data !== "object" || data === null || Array.isArray(data)) return {}
    return Object.fromEntries(
      Object.entries(data).filter(([, n]) => Number.isInteger(n) && (n as number) > 0),
    ) as Record<string, number>
  } catch {
    return {}
  }
}

function loadPending(): Record<string, number> {
  try {
    return parsePending(globalThis.localStorage.getItem(PENDING_KEY))
  } catch {
    return {}
  }
}

function savePending(pending: Record<string, number>): void {
  try {
    if (Object.keys(pending).length > 0)
      globalThis.localStorage.setItem(PENDING_KEY, JSON.stringify(pending))
    else globalThis.localStorage.removeItem(PENDING_KEY)
  } catch {
    // storage full or blocked: drop the offline writes
  }
}

/** Sends writes cached while offline one by one, stops at the first failure. Call once at app start. */
export async function statsFlush(): Promise<void> {
  if (!onProd()) return
  const pending = loadPending()
  for (const [origin, count] of Object.entries(pending)) {
    for (let left = count; left > 0; left--) {
      if (!(await send(origin))) return savePending(pending)
      if (left > 1) pending[origin] = left - 1
      else delete pending[origin]
    }
  }
  savePending(pending)
}

/** Counts one use of `origin`; offline writes are cached and sent by the next write or statsFlush. */
export async function statsWrite(origin: string): Promise<void> {
  if (!onProd()) return
  if (await send(origin)) return statsFlush()
  const pending = loadPending()
  pending[origin] = (pending[origin] ?? 0) + 1
  savePending(pending)
}

export function runStatsSelfCheck(): void {
  const assert = (cond: boolean, msg: string) => {
    if (!cond) throw new Error(`selfcheck: ${msg}`)
  }
  assert(parseStats({ accesscounts: 7, accesscounts7: 2 })?.accesscounts === 7, "reads count")
  assert(parseStats({ accesscounts: 0, accesscounts7: 0 })?.accesscounts === 0, "reads zero")
  assert(parseStats({ accesscounts: "7", accesscounts7: 2 }) === null, "rejects string")
  assert(parseStats({ accesscounts: Number.NaN, accesscounts7: 2 }) === null, "rejects NaN")
  assert(parseStats({}) === null, "rejects missing field")
  assert(parseStats(null) === null, "rejects null")
  assert(parseStats("nope") === null, "rejects string body")
  assert(Object.values(parsePending('{"a":3}'))[0] === 3, "reads pending")
  assert(Object.keys(parsePending(null)).length === 0, "null pending")
  assert(Object.keys(parsePending('{"a":-1,"b":"x","c":1.5}')).length === 0, "rejects junk pending")
  assert(Object.keys(parsePending("[1]")).length === 0, "rejects array pending")
  assert(Object.keys(parsePending("{")).length === 0, "rejects broken json")
}
