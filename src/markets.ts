import { clients } from "./clients.js"
import { type Candle, type Exchange, type Interval, intervals, type Quote } from "./domain.js"
export interface Rules {
  tick: string
  lot: string
  minSize?: string
  minCost?: string
}
interface Market {
  quote(): Promise<Quote>
  rules(): Promise<Rules>
  candles(start: number, end: number): Promise<Candle[]>
}
function bar(t: unknown, o: unknown, h: unknown, l: unknown, c: unknown, v: unknown): Candle {
  return {
    time: Number(t),
    open: Number(o),
    high: Number(h),
    low: Number(l),
    close: Number(c),
    volume: Number(v),
  }
}
function standard([t, o, h, l, c, v]: readonly unknown[]) {
  return bar(t, o, h, l, c, v)
}
function quote(bid: unknown, ask: unknown) {
  return { bid: Number(bid), ask: Number(ask) }
}
function unit(decimals: unknown) {
  return `1e-${String(decimals)}`
}
function pages(step: number, limit: number, fetch: (from: number, to: number) => Promise<Candle[]>) {
  return async (start: number, end: number) => {
    const result: Candle[] = []
    for (let from = start; from < end; from += limit * step)
      result.push(...(await fetch(from, Math.min(end, from + limit * step))))
    return result
  }
}
export function market(exchange: Exchange, instrument: string, interval: Interval, baseUrl?: string): Market {
  const sdk = clients(undefined, baseUrl)
  const step = intervals[interval],
    hourly = interval === "1h"
  const symbol = instrument.replace("/", ""),
    instId = instrument.replace("/", "-")
  switch (exchange) {
    case "gateio": {
      const c = sdk.gateio(),
        p = { currency_pair: instrument.replace("/", "_") }
      return {
        async quote() {
          const [r] = await c.getSpotTicker(p)
          return quote(r.highest_bid, r.lowest_ask)
        },
        async rules() {
          const r = await c.getSpotCurrencyPair(p)
          return {
            tick: unit(r.precision),
            lot: unit(r.amount_precision),
            minSize: r.min_base_amount,
            minCost: r.min_quote_amount,
          }
        },
        candles: pages(step, 999, async (a, b) =>
          (await c.getSpotCandles({ ...p, interval, from: a / 1000, to: b / 1000 - 1 })).map(
            ([t, , close, h, l, o, v]) => bar(+t * 1000, o, h, l, close, v),
          ),
        ),
      }
    }
    case "kucoin": {
      const c = sdk.kucoin(),
        p = { symbol: instId }
      return {
        async quote() {
          const { data: r } = await c.getTicker(p)
          return quote(r.bestBid, r.bestAsk)
        },
        async rules() {
          const { data: r } = await c.getSymbol(p)
          return { tick: r.priceIncrement, lot: r.baseIncrement, minSize: r.baseMinSize, minCost: r.minFunds }
        },
        candles: pages(step, 1499, async (a, b) =>
          (
            await c.getKlines({
              ...p,
              type: hourly ? "1hour" : "15min",
              startAt: a / 1000,
              endAt: b / 1000 - 1,
            })
          ).data.map(([t, o, close, h, l, v]) => bar(+t * 1000, o, h, l, close, v)),
        ),
      }
    }
    case "coinbase": {
      const c = sdk.coinbase(),
        p = { product_id: instId }
      return {
        async quote() {
          const { pricebook: r } = await c.getPublicProductBook({ ...p, limit: 1 })
          return quote(r.bids[0].price, r.asks[0].price)
        },
        async rules() {
          const r = await c.getPublicProduct(p)
          return {
            tick: r.price_increment || r.quote_increment,
            lot: r.base_increment,
            minSize: r.base_min_size,
            minCost: r.quote_min_size,
          }
        },
        candles: pages(step, 300, async (a, b) =>
          (
            await c.getPublicProductCandles({
              ...p,
              start: String(a / 1000),
              end: String(b / 1000 - 1),
              granularity: hourly ? "ONE_HOUR" : "FIFTEEN_MINUTE",
              limit: 300,
            })
          ).candles.map((r) => bar(+r.start * 1000, r.open, r.high, r.low, r.close, r.volume)),
        ),
      }
    }
    case "hyperliquid": {
      const c = sdk.hyperliquid()
      return {
        async quote() {
          const { levels } = await c.getOrderBook({ coin: instrument })
          return quote(levels[0][0].px, levels[1][0].px)
        },
        async rules() {
          const r = await c.resolveAsset(instrument)
          if (r.kind !== "spot" || r.szDecimals === undefined) throw new Error("Unsupported spot asset")
          return { tick: unit(8 - r.szDecimals), lot: unit(r.szDecimals), minCost: "10" }
        },
        async candles(startTime, end) {
          return (await c.getCandles({ coin: instrument, interval, startTime, endTime: end - 1 })).map((r) =>
            bar(r.t, r.o, r.h, r.l, r.c, r.v),
          )
        },
      }
    }
    case "kraken": {
      const c = sdk.kraken(),
        pair = symbol
      return {
        async quote() {
          const [r] = Object.values((await c.getTicker({ pair })).result)
          return quote(r.b[0], r.a[0])
        },
        async rules() {
          const [r] = Object.values((await c.getAssetPairs({ pair })).result)
          return {
            tick: r.tick_size || unit(r.pair_decimals),
            lot: unit(r.lot_decimals),
            minSize: r.ordermin,
            minCost: r.costmin,
          }
        },
        async candles(a) {
          const { result } = await c.getCandles({ pair, since: a / 1000, interval: hourly ? 60 : 15 })
          return Object.values(result).flatMap((rows) =>
            typeof rows === "number"
              ? []
              : rows.map(([t, o, h, l, close, , v]) => bar(t * 1000, o, h, l, close, v)),
          )
        },
      }
    }
    case "htx": {
      const c = sdk.htx(),
        p = { symbol: symbol.toLowerCase() }
      return {
        async quote() {
          const { tick } = await c.getTicker(p)
          return quote(tick.bid[0], tick.ask[0])
        },
        async rules() {
          const r = (await c.getMarketSymbolsSettings()).data.find((x) => x.symbol === p.symbol)
          if (!r) throw new Error("Unsupported HTX symbol")
          return { tick: unit(r.pp), lot: unit(r.ap), minCost: String(r.minov ?? 0) }
        },
        async candles(a, b) {
          return (
            await c.getKlines({
              ...p,
              period: hourly ? "60min" : "15min",
              size: Math.min(2000, (b - a) / step + 1),
            })
          ).data.map((r) => bar(r.id * 1000, r.open, r.high, r.low, r.close, r.amount))
        },
      }
    }
    case "binance": {
      const c = sdk.binance()
      return {
        async quote() {
          const res = await c.getSymbolOrderBookTicker({ symbol }),
            r = Array.isArray(res) ? res[0] : res
          return quote(r.bidPrice, r.askPrice)
        },
        async rules() {
          const { filters } = (await c.getExchangeInfo({ symbol })).symbols[0]
          const tick = filters.find((f) => f.filterType === "PRICE_FILTER"),
            lot = filters.find((f) => f.filterType === "LOT_SIZE"),
            min = filters.find((f) => f.filterType === "NOTIONAL" || f.filterType === "MIN_NOTIONAL")
          if (!tick || !lot) throw new Error("Missing trading rules")
          return {
            tick: String(tick.tickSize),
            lot: String(lot.stepSize),
            minSize: String(lot.minQty),
            minCost: String(min?.minNotional ?? 0),
          }
        },
        candles: pages(step, 1000, async (a, b) =>
          (await c.getKlines({ symbol, interval, startTime: a, endTime: b - 1, limit: 1000 })).map(standard),
        ),
      }
    }
    case "bybit": {
      const c = sdk.bybit(),
        p = { symbol, category: "spot" } as const
      return {
        async quote() {
          const [r] = (await c.getTickers(p)).result.list
          return quote(r.bid1Price, r.ask1Price)
        },
        async rules() {
          const [r] = (await c.getInstrumentsInfo(p)).result.list
          return {
            tick: r.priceFilter.tickSize,
            lot: r.lotSizeFilter.basePrecision,
            minCost: r.lotSizeFilter.minOrderAmt,
            minSize: r.lotSizeFilter.minOrderQty,
          }
        },
        candles: pages(step, 1000, async (a, b) =>
          (
            await c.getKline({ ...p, interval: hourly ? "60" : "15", start: a, end: b - 1, limit: 1000 })
          ).result.list.map(standard),
        ),
      }
    }
    case "okx": {
      const c = sdk.okx()
      return {
        async quote() {
          const [r] = await c.getTicker({ instId })
          return quote(r.bidPx, r.askPx)
        },
        async rules() {
          const [r] = await c.getInstruments({ instType: "SPOT", instId })
          return { tick: r.tickSz, lot: r.lotSz, minSize: r.minSz }
        },
        candles: pages(step, 100, async (a, b) =>
          (
            await c.getHistoricCandles({
              instId,
              bar: hourly ? "1H" : "15m",
              before: String(a - 1),
              after: String(b),
              limit: "100",
            })
          ).map(standard),
        ),
      }
    }
    case "bitget": {
      const c = sdk.bitget()
      return {
        async quote() {
          const [r] = (await c.getSpotTicker({ symbol })).data
          return quote(r.bidPr, r.askPr)
        },
        async rules() {
          const [r] = (await c.getSpotSymbolInfo({ symbol })).data
          return { tick: unit(r.pricePrecision), lot: unit(r.quantityPrecision), minCost: r.minTradeUSDT }
        },
        candles: pages(step, 999, async (a, b) =>
          (
            await c.getSpotCandles({
              symbol,
              granularity: hourly ? "1h" : "15min",
              startTime: String(a),
              endTime: String(b - 1),
              limit: "1000",
            })
          ).data.map(standard),
        ),
      }
    }
  }
}
