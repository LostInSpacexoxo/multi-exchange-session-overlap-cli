import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { exchanges, schedulePlan } from "../dist/index.js"
import { Journal } from "../dist/journal.js"
import { limit } from "../dist/plan.js"
import { credentials } from "./server.mjs"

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
  db.cancelled(id)
  assert.throws(() => db.owned(id, "kucoin", auth))
  db.close()
})
test("rolling hour spans UTC midnight, daily budget resets and cancellations retain spend", (t) => {
  const db = new Journal(file(t)),
    hour = 3600000
  const add = (usd, h) => {
    const id = db.reserve("binance", "BTC/USDT", usd, options.now + h * hour)
    db.record(id, "binance", "BTC/USDT", "123", credentials("binance"))
    db.cancelled(id)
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
