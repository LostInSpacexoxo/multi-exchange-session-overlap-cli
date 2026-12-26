export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const
export type Exchange = (typeof exchanges)[number]
export const intervals = { "1h": 3600000, "15m": 900000 }
export type Interval = keyof typeof intervals
const hours = {
  asia: [0, 9],
  europe: [7, 16],
  us: [13, 22],
  "asia-europe": [7, 9],
  "europe-us": [13, 16],
  "off-peak": [22, 24],
} as const
export type Window = keyof typeof hours
export const windows = Object.keys(hours) as Window[]
export const day = 86400000
export function sessions(now = Date.now()) {
  const hour = new Date(now).getUTCHours()
  return windows.map((window) => {
    const [start, end] = hours[window]
    return { window, start, end, active: start <= hour && hour < end }
  })
}
export function occurrence(window: Window, now = Date.now()) {
  if (!windows.includes(window) || !Number.isFinite(now)) throw new Error("Invalid window or timestamp")
  const [a, b] = hours[window]
  let midnight = Math.floor(now / day) * day
  if (now >= midnight + b * 3600000) midnight += day
  return { start: midnight + a * 3600000, end: midnight + b * 3600000 }
}
export function pair(symbol: string, exchange: Exchange) {
  if (!exchanges.includes(exchange)) throw new Error("Unknown exchange")
  const [base, quote] = symbol.toUpperCase().split("/")
  if (!/^[A-Z0-9]{1,16}\/[A-Z0-9]{1,16}$/.test(symbol.toUpperCase()) || base === quote)
    throw new Error("Expected BASE/QUOTE")
  if (exchange === "hyperliquid")
    return [base === "BTC" || base === "ETH" ? `U${base}` : base, quote === "USDT" ? "USDC" : quote].join("/")
  if (exchange === "kraken" && base === "BTC") return `XBT/${quote}`
  return [base, quote].join("/")
}
export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}
export interface Quote {
  bid: number
  ask: number
}
export function validQuote(q: Quote) {
  return q.bid > 0 && q.ask >= q.bid && Number.isFinite(q.ask)
}
export function validBar(b: Candle) {
  return (
    Number.isSafeInteger(b.time) &&
    b.low > 0 &&
    b.low <= Math.min(b.open, b.close) &&
    Math.max(b.open, b.close) <= b.high &&
    Number.isFinite(b.high) &&
    b.volume >= 0 &&
    Number.isFinite(b.volume)
  )
}
const mean = (a: number[]) => a.reduce((sum, n) => sum + n, 0) / a.length
const rms = (a: number[]) => Math.sqrt(mean(a.map((n) => n * n)))
export function analyze(candles: Candle[], interval: Interval, quote: Quote | null) {
  const step = intervals[interval]
  const index = new Map(candles.filter(validBar).map((b) => [b.time, b]))
  const bars = [...index.values()]
  const baseline = mean(bars.map((b) => b.volume))
  const factor = Math.sqrt((365 * day) / step)
  const spreadBps =
    quote && validQuote(quote) ? (20000 * (quote.ask - quote.bid)) / (quote.ask + quote.bid) : null
  return sessions(0).flatMap(({ window, start, end }) => {
    const sample = bars.filter((b) => {
      const h = new Date(b.time).getUTCHours()
      return h >= start && h < end
    })
    if (!sample.length) return []
    const returns = sample.flatMap((b) => {
      const prev = index.get(b.time - step)
      return prev ? [Math.log(b.close / prev.close)] : []
    })
    const closeToClose = returns.length ? rms(returns) : null
    const parkinson = rms(sample.map((b) => Math.log(b.high / b.low))) / Math.sqrt(4 * Math.log(2))
    const rangeBps = mean(sample.map((b) => (10000 * (b.high - b.low)) / b.open))
    const volumeSurge = baseline ? mean(sample.map((b) => b.volume)) / baseline : null
    // A snapshot cannot recover historical spreads. Compare it to typical movement instead.
    const compression = spreadBps === null ? null : (100 * rangeBps) / (rangeBps + spreadBps || 1)
    const liquidityScore =
      volumeSurge === null || spreadBps === null ? null : volumeSurge / (1 + rangeBps + spreadBps)
    return [
      {
        window,
        bars: sample.length,
        parkinson,
        parkinsonAnnualized: parkinson * factor,
        closeToClose,
        closeAnnualized: closeToClose === null ? null : closeToClose * factor,
        rangeBps,
        volumeSurge,
        spreadBps,
        compression,
        liquidityScore,
        breakoutScore: parkinson * 10000,
      },
    ]
  })
}
export type Metric = ReturnType<typeof analyze>[number]
export function rank(metrics: Metric[]) {
  function by(key: "liquidityScore" | "breakoutScore") {
    return metrics
      .filter((m) => m[key] !== null)
      .sort((a, b) => Number(b[key]) - Number(a[key]))
      .map((m) => m.window)
  }
  return { metrics, liquidity: by("liquidityScore"), breakout: by("breakoutScore") }
}
export function aggregate(venues: { metrics: Metric[] }[]) {
  return rank(
    windows.flatMap((window) => {
      const rows = venues.flatMap((v) => v.metrics.filter((m) => m.window === window))
      if (!rows.length) return []
      const row = { ...rows[0] }
      for (const key of Object.keys(row) as (keyof Metric)[]) {
        if (key === "window") continue
        const values = rows.map((m) => m[key]).filter((n) => n !== null)
        if (key === "bars") row.bars = values.reduce((sum, n) => sum + n, 0)
        else if (values.length) row[key] = mean(values)
      }
      return [row]
    }),
  )
}
