import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { exchanges, schedulePlan } from "../dist/index.js"
import { Journal } from "../dist/journal.js"
import { limit } from "../dist/plan.js"
import { credentials, server } from "./server.mjs"

const options = {
  symbol: "BTC/USDT",
  side: "buy",
  window: "europe-us",
  notionalUsd: 100,
  fixture: true,
  now: Date.UTC(2026, 0, 1),
}
test("dry templates match SDK arguments and never round up notional", async () => {
  for (const exchange of exchanges) {
    for (const side of ["buy", "sell"]) {
      const plan = await schedulePlan({ ...options, exchange, side })
      assert.equal(plan.dryRun, true)
      assert.equal(plan.request.exchange, exchange)
      assert.ok(+plan.estimatedUsd <= 100)
      assert.ok(side === "buy" ? +plan.price < plan.quote.bid : +plan.price > plan.quote.ask)
      assert.equal(plan.start, options.now + 13 * 3600000)
    }
  }
  assert.deepEqual((await schedulePlan(options)).request.payload, {
    symbol: "BTCUSDT",
    type: "LIMIT",
    timeInForce: "GTC",
    side: "BUY",
    quantity: "0.002",
    price: "49975",
  })
  assert.deepEqual(limit({ bid: 21.33, ask: 21.34 }, { tick: "0.05", lot: "0.1" }, "sell", 100, 0, false), {
    price: "21.35",
    size: "4.6",
    estimatedUsd: "98.21",
  })
  for (const change of [
    { notionalUsd: 100.01 },
    { notionalUsd: 0 },
    { notionalUsd: NaN },
    { notionalUsd: 1.005 },
    { symbol: "ETH/BTC" },
    { offsetBps: -1 },
    { side: "short" },
    { window: "bad" },
  ])
    await assert.rejects(schedulePlan({ ...options, ...change }))
})
function file(t) {
  const path = mkdtempSync(join(tmpdir(), "session-"))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
test("reservations survive reopening and enforce outstanding cap across connections", (t) => {
  const dir = file(t)
  const a = new Journal(dir),
    b = new Journal(dir)
  const id = a.reserve("bybit", "BTC/USDT", 50)
  a.close()
  assert.throws(() => b.owned(id, "bybit", credentials("bybit")), /matching/)
  b.reserve("kraken", "ETH/USD", 50)
  const c = new Journal(dir)
  c.reserve("bybit", "BTC/USDT", 50)
  assert.throws(() => b.reserve("bybit", "BTC/USDT", 1), /Risk cap/)
  b.close()
  c.close()
})
test("receipt binds exact credentials, order and venue, rejects tampering and replay", (t) => {
  const dir = file(t),
    db = new Journal(dir)
  const auth = credentials("kucoin")
  const id = db.reserve("kucoin", "BTC/USDT", 100)
  db.record(id, "kucoin", "BTC/USDT", "123", auth)
  assert.equal(db.owned(id, "kucoin", auth).orderId, "123")
  assert.throws(() => db.owned(id, "bybit", auth))
  for (const field of Object.keys(auth))
    assert.throws(() => db.owned(id, "kucoin", { ...auth, [field]: undefined }))
  const other = new DatabaseSync(join(dir, "orders.sqlite"))
  other.exec("UPDATE orders SET orderId='999'")
  assert.throws(() => db.owned(id, "kucoin", auth))
  other.exec("UPDATE orders SET orderId='123'")
  other.close()
  db.closed(id)
  assert.throws(() => db.owned(id, "kucoin", auth))
  db.close()
})
test("rolling hour spans UTC midnight, daily budget resets and cancellations retain spend", (t) => {
  const db = new Journal(file(t)),
    hour = 3600000
  const add = (usd, h) => {
    const id = db.reserve("binance", "BTC/USDT", usd, options.now + h * hour)
    db.record(id, "binance", "BTC/USDT", "123", credentials("binance"))
    db.closed(id)
  }
  for (const h of [22, 23.5]) {
    add(100, h)
    add(100, h)
    add(50, h)
    assert.throws(() => add(0.01, h + 0.5))
  }
  assert.throws(() => add(1, 23.99))
  assert.throws(() => add(1, 24))
  add(100, 24.5)
  add(100, 24.5)
  add(50, 24.5)
  add(100, 25.5)
  add(100, 25.5)
  add(50, 25.5)
  assert.throws(() => add(1, 27))
  db.close()
})

import { cancelOwned, place } from "../dist/live.js"

test("live orchestration reserves before sending and checks ownership and terminal status", async (t) => {
  t.mock.method(Date, "now", () => options.now + 14 * 3600000)
  const directory = file(t)
  let status = "NEW",
    submissions = 0,
    reserved = false
  const { calls, baseUrl } = await server(t, (r) => {
    if (r.path === "/api/v3/exchangeInfo")
      return {
        symbols: [
          {
            filters: [
              { filterType: "PRICE_FILTER", tickSize: "0.01" },
              { filterType: "LOT_SIZE", stepSize: "0.00001", minQty: "0.00001" },
            ],
          },
        ],
      }
    if (r.path === "/api/v3/ticker/bookTicker") return { bidPrice: "100", askPrice: "101" }
    if (r.path === "/api/v3/order") {
      if (r.method === "POST") {
        const check = new DatabaseSync(join(directory, "orders.sqlite"))
        reserved = check.prepare("SELECT count(*) AS n FROM orders WHERE state='pending'").get().n > 0
        check.close()
        if (++submissions > 1) return undefined
      }
      return { orderId: 123, status: r.method === "DELETE" ? "CANCELED" : status }
    }
  })
  const local = { directory, baseUrl, auth: credentials("binance") }
  const opts = { ...options, exchange: "binance", now: undefined, fixture: false, notionalUsd: 50 }
  await assert.rejects(place({ ...opts, window: "asia" }, local), /Outside/)
  assert.equal(calls.length, 0)
  const { id } = await place(opts, local)
  assert.equal(reserved, true)
  const count = calls.length
  assert.equal((await cancelOwned(id, "binance", false, local)).dryRun, true)
  await assert.rejects(cancelOwned("123", "binance", true, local), /matching/)
  await assert.rejects(
    cancelOwned(id, "binance", true, { ...local, auth: credentials("binance") }),
    /matching/,
  )
  assert.equal(calls.length, count)
  await assert.rejects(cancelOwned(id, "binance", true, local), /retained/)
  await assert.rejects(place(opts, local), /Reservation retained/)
  await assert.rejects(place(opts, local), /Reservation retained/)
  await assert.rejects(place(opts, local), /Risk cap/)
  assert.equal(submissions, 3)
  status = "FILLED"
  assert.equal((await cancelOwned(id, "binance", true, local)).closed, true)
  await assert.rejects(cancelOwned(id, "binance", true, local), /matching/)
})
