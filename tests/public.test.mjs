import assert from "node:assert/strict"
import test from "node:test"
import { exchanges, pair } from "../dist/domain.js"
import { market } from "../dist/markets.js"
import { scanMarkets } from "../dist/scan.js"
import { meta, server } from "./server.mjs"

const time = Date.UTC(2026, 0, 1, 7)
const sec = time / 1000
const rows = [[time, "100", "110", "90", "105", "4", "420"]]
const ku = (data) => ({ code: "200000", data })
const ok = (data) => ({ code: "0", msg: "", data })
const bg = (data) => ({ code: "00000", data })
const kr = (r) => ({ error: [], result: { XBTUSDT: r } })
const bb = (...list) => ({ retCode: 0, retMsg: "OK", result: { list } })
const responses = {
  "/spot/candlesticks": [[sec, "420", "105", "110", "90", "100", "4", true]],
  "/spot/tickers": [{ highest_bid: "100", lowest_ask: "101" }],
  "/spot/currency_pairs/BTC_USDT": { precision: 2, amount_precision: 5 },
  "/api/v1/market/candles": ku([[sec, "100", "105", "110", "90", "4", "420"]]),
  "/api/v1/market/orderbook/level1": ku({ bestBid: "100", bestAsk: "101" }),
  "/api/v2/symbols/BTC-USDT": ku({ priceIncrement: "0.01", baseIncrement: "0.00001" }),
  "/api/v3/brokerage/market/products/BTC-USDT/candles": {
    candles: [{ start: String(sec), open: "100", close: "105", high: "110", low: "90", volume: "4" }],
  },
  "/api/v3/brokerage/market/product_book": {
    pricebook: { bids: [{ price: "100" }], asks: [{ price: "101" }] },
  },
  "/api/v3/brokerage/market/products/BTC-USDT": { price_increment: "0.01", base_increment: "0.00001" },
  "/0/public/OHLC": kr([[sec, "100", "110", "90", "105", "99", "4", 7]]),
  "/0/public/Ticker": kr({ b: ["100"], a: ["101"] }),
  "/0/public/AssetPairs": kr({ pair_decimals: 2, lot_decimals: 5 }),
  "/market/history/kline": {
    status: "ok",
    data: [{ id: sec, open: 100, high: 110, low: 90, close: 105, amount: 4, vol: 420 }],
  },
  "/market/detail/merged": { status: "ok", tick: { bid: [100, 2], ask: [101, 3] } },
  "/v1/settings/common/market-symbols": { status: "ok", data: [{ symbol: "btcusdt", pp: 2, ap: 5 }] },
  "/api/v3/klines": rows,
  "/api/v3/ticker/bookTicker": { bidPrice: "100", askPrice: "101" },
  "/api/v3/exchangeInfo": {
    symbols: [
      {
        filters: [
          { filterType: "PRICE_FILTER", tickSize: "0.01" },
          { filterType: "LOT_SIZE", stepSize: "0.00001", minQty: "0.00001" },
        ],
      },
    ],
  },
  "/v5/market/kline": bb(...rows),
  "/v5/market/tickers": bb({ bid1Price: "100", ask1Price: "101" }),
  "/v5/market/instruments-info": bb({
    priceFilter: { tickSize: "0.01" },
    lotSizeFilter: { basePrecision: "0.00001" },
  }),
  "/api/v5/market/history-candles": ok(rows),
  "/api/v5/market/ticker": ok([{ bidPx: "100", askPx: "101" }]),
  "/api/v5/public/instruments": ok([{ tickSz: "0.01", lotSz: "0.00001" }]),
  "/api/v2/spot/market/candles": bg(rows),
  "/api/v2/spot/market/tickers": bg([{ bidPr: "100", askPr: "101" }]),
  "/api/v2/spot/public/symbols": bg([{ pricePrecision: "2", quantityPrecision: "5" }]),
}
const info = {
  ...meta,
  candleSnapshot: [{ t: time, o: "100", h: "110", l: "90", c: "105", v: "4" }],
  l2Book: { levels: [[{ px: "100" }], [{ px: "101" }]] },
}
const options = { symbol: "BTC/USDT", now: time + 3600000, lookbackDays: 1 }
test("real SDKs normalize candles, level one and trading rules without credentials", async (t) => {
  const { baseUrl, calls } = await server(t, (r) =>
    r.path === "/info" ? info[r.body.type] : responses[r.path],
  )
  for (const interval of ["1h", "15m"]) {
    const report = await scanMarkets({ ...options, interval }, baseUrl)
    assert.deepEqual(report.errors, [])
    assert.equal(report.venues.length, 10)
    for (const v of report.venues) {
      assert.deepEqual(v.quote, { bid: 100, ask: 101 }, v.exchange)
      assert.equal(v.metrics[0].rangeBps, 2000)
      assert.equal(v.barCount, 1)
    }
  }
  for (const name of exchanges) {
    const m = market(name, pair(options.symbol, name), "1h", baseUrl)
    assert.deepEqual(
      (await m.candles(time, time + 3600000))[0],
      { time, open: 100, high: 110, low: 90, close: 105, volume: 4 },
      name,
    )
    const rules = await m.rules()
    assert.equal(+rules.lot, 0.00001, name)
    assert.equal(+rules.tick, name === "hyperliquid" ? 0.001 : 0.01, name)
  }
  assert.equal(calls.find((r) => r.path.includes("market-symbols")).query.symbols, undefined)
  for (const r of calls)
    assert.doesNotMatch(Object.keys(r.headers).join(" "), /authorization|api-key|signature/)
})
test("unavailable venues and quotes, duplicate and unclosed bars", async (t) => {
  const { baseUrl } = await server(t, (r) =>
    r.path === "/api/v3/klines" ? [...rows, ...rows, [time + 3600000, ...rows[0].slice(1)]] : undefined,
  )
  const report = await scanMarkets({ ...options, exchanges: ["binance", "bybit"] }, baseUrl)
  assert.equal(report.errors[0].exchange, "bybit")
  assert.equal(report.venues[0].barCount, 1)
  assert.equal(report.venues[0].quote, null)
  assert.deepEqual(report.aggregate.liquidity, [])
})
