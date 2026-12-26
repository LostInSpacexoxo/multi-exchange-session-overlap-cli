import { Decimal } from "decimal.js"
import { type Exchange, occurrence, pair, type Quote, validQuote, type Window } from "./domain.js"
import { market, type Rules } from "./markets.js"
import { order, type Side } from "./orders.js"
import { fixtureQuote } from "./scan.js"

export interface PlanOptions {
  symbol: string
  exchange?: Exchange
  side: Side
  window: Window
  notionalUsd: number
  offsetBps?: number
  fixture?: boolean
  now?: number
}

export function cents(usd: number) {
  if (!Number.isFinite(usd) || usd <= 0 || usd > 100 || new Decimal(usd).decimalPlaces() > 2)
    throw new Error("Order must be $0.01–$100, in whole cents")
  return Math.round(usd * 100)
}

export function limit(
  quote: Quote,
  rules: Rules,
  side: Side,
  usd: number,
  offset: number,
  hyperliquid: boolean,
) {
  if (!validQuote(quote)) throw new Error("Invalid BBO")
  const tick = new Decimal(rules.tick),
    lot = new Decimal(rules.lot)
  if (!tick.isFinite() || !lot.isFinite() || tick.lte(0) || lot.lte(0))
    throw new Error("Invalid market increments")
  const buy = side === "buy",
    round = buy ? Decimal.ROUND_FLOOR : Decimal.ROUND_CEIL
  const target = new Decimal(buy ? quote.bid : quote.ask).mul(10000 + (buy ? -offset : offset)).div(10000)
  let price = target.toNearest(tick, round)
  if (hyperliquid && !price.isInteger()) price = price.toSignificantDigits(5, round)
  if (price.lte(0)) throw new Error("Invalid rounded price")
  const size = new Decimal(usd).div(price).toNearest(lot, Decimal.ROUND_FLOOR)
  const cost = size.mul(price)
  if (
    size.lte(0) ||
    size.lt(rules.minSize ?? 0) ||
    cost.lt(rules.minCost ?? 0) ||
    !cost.isFinite() ||
    cost.gt(usd)
  )
    throw new Error("Order outside market limits")
  return { price: price.toFixed(), size: size.toFixed(), estimatedUsd: cost.toFixed() }
}

export function schedulePlan(options: PlanOptions) {
  return prepare(options)
}
export async function prepare(
  {
    symbol,
    exchange = "binance",
    side,
    window,
    notionalUsd,
    offsetBps = 5,
    fixture = false,
    now = Date.now(),
  }: PlanOptions,
  account?: string,
  baseUrl?: string,
) {
  const instrument = pair(symbol, exchange)
  const { start, end } = occurrence(window, now)
  cents(notionalUsd)
  if (!["buy", "sell"].includes(side) || !Number.isFinite(offsetBps) || offsetBps < 0 || offsetBps > 1000)
    throw new Error("Use buy or sell and an offset of 0–1000 bps")
  if (!/\/(USD|USDC|USDT)$/.test(instrument)) throw new Error("Plans require a USD, USDC or USDT quote")
  let quote = fixtureQuote(exchange),
    rules: Rules = { tick: "0.01", lot: "0.00001" }
  if (!fixture) {
    try {
      const m = market(exchange, instrument, "1h", baseUrl)
      ;[quote, rules] = await Promise.all([m.quote(), m.rules()])
    } catch {
      throw new Error("Cannot obtain BBO and market rules")
    }
  }
  const amounts = limit(quote, rules, side, notionalUsd, offsetBps, exchange === "hyperliquid")
  return {
    dryRun: true,
    fixture,
    symbol,
    instrument,
    side,
    window,
    start,
    end,
    notionalUsd,
    offsetBps,
    quote,
    ...amounts,
    request: order(exchange, instrument, side, amounts.price, amounts.size, account),
  }
}
