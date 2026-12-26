import {
  aggregate,
  analyze,
  type Candle,
  day,
  type Exchange,
  exchanges,
  type Interval,
  intervals,
  pair,
  rank,
  validBar,
  validQuote,
} from "./domain.js"
import { market } from "./markets.js"

export interface ScanOptions {
  symbol: string
  exchanges?: readonly Exchange[]
  interval?: Interval
  lookbackDays?: number
  fixture?: boolean
  now?: number
}
export function fixtureQuote(exchange: Exchange) {
  return { bid: 50000, ask: 50001 + exchanges.indexOf(exchange) }
}
function fixtures(start: number, end: number, step: number) {
  return Array.from({ length: (end - start) / step }, (_, i) => {
    const time = start + i * step,
      h = new Date(time).getUTCHours()
    const surge = h >= 13 && h < 16,
      range = h >= 7 && h < 9 ? 300 : surge ? 25 : 100
    return {
      time,
      open: 50000,
      high: 50000 + range,
      low: 50000 - range,
      close: 50000 + ((i % 2 ? 1 : -1) * range) / 2,
      volume: surge ? 100 : 10,
    }
  })
}
export function scan(options: ScanOptions) {
  return scanMarkets(options)
}
export async function scanMarkets(
  {
    symbol,
    exchanges: selected = exchanges,
    interval = "1h",
    lookbackDays = 7,
    fixture = false,
    now = Date.now(),
  }: ScanOptions,
  baseUrl?: string,
) {
  if (!Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 30)
    throw new Error("Lookback must be 1–30 days")
  if (!Object.hasOwn(intervals, interval) || !selected.length || !Number.isSafeInteger(now))
    throw new Error("Invalid scan options")
  const step = intervals[interval],
    end = Math.floor(now / step) * step,
    start = end - day * lookbackDays
  const requests = [...new Set(selected)].map((exchange) => ({
    exchange,
    instrument: pair(symbol, exchange),
  }))
  const results = await Promise.all(
    requests.map(async ({ exchange, instrument }) => {
      try {
        const source = fixture ? null : market(exchange, instrument, interval, baseUrl)
        const [candles, snapshot] = source
          ? await Promise.all([source.candles(start, end), source.quote().catch(() => null)])
          : [fixtures(start, end, step), fixtureQuote(exchange)]
        const index = new Map<number, Candle>()
        for (const b of candles)
          if (validBar(b) && b.time >= start && b.time < end && b.time % step === 0) index.set(b.time, b)
        if (!index.size) throw new Error("Empty history")
        const quote = snapshot && validQuote(snapshot) ? snapshot : null
        const warnings: string[] = []
        if (!quote) warnings.push("BBO unavailable")
        if (index.size < (end - start) / step) warnings.push("Incomplete history")
        return {
          exchange,
          instrument,
          quote,
          warnings,
          barCount: index.size,
          ...rank(analyze([...index.values()], interval, quote)),
        }
      } catch {
        return { exchange, instrument, error: "No usable candles or unsupported market" }
      }
    }),
  )
  const venues = results.filter((v) => v.error === undefined)
  const errors = results.filter((v) => v.error !== undefined)
  return { symbol, interval, start, end, fixture, venues, errors, aggregate: aggregate(venues) }
}
