import assert from "node:assert/strict"
import test from "node:test"
import { analyze, exchanges, occurrence, scan, sessions } from "../dist/index.js"

const now = Date.UTC(2026, 0, 1)
test("UTC boundaries include parent windows and cross midnight", () => {
  const active = (h) =>
    sessions(now + h * 3600000)
      .filter((s) => s.active)
      .map((s) => s.window)
  assert.deepEqual(active(7), ["asia", "europe", "asia-europe"])
  assert.deepEqual(active(9), ["europe"])
  assert.deepEqual(active(13), ["europe", "us", "europe-us"])
  assert.deepEqual(active(16), ["us"])
  assert.deepEqual(active(22), ["off-peak"])
  assert.deepEqual(active(24), ["asia"])
  assert.deepEqual(occurrence("off-peak", now + 23 * 3600000), {
    start: now + 22 * 3600000,
    end: now + 86400000,
  })
  assert.equal(occurrence("asia", now + 9 * 3600000).start, now + 86400000)
})
test("realized returns use adjacent bars only, and volume compares against all hours", () => {
  const bars = Array.from({ length: 24 }, (_, i) => ({
    time: now + i * 3600000,
    open: 100,
    high: 110,
    low: 100,
    close: i >= 7 ? 110 : 100,
    volume: i === 7 ? 25 : 1,
  }))
  const row = analyze(bars, "1h", { bid: 99, ask: 101 }).find((r) => r.window === "asia-europe")
  assert.equal(row.bars, 2)
  assert.equal(row.volumeSurge, 6.5)
  assert.equal(row.spreadBps, 200)
  assert.equal(row.rangeBps, 1000)
  assert.ok(Math.abs(row.parkinson - Math.log(1.1) / Math.sqrt(4 * Math.log(2))) < 1e-12)
  assert.ok(Math.abs(row.closeAnnualized - Math.log(1.1) * Math.sqrt(365 * 12)) < 1e-12)
  assert.equal(analyze([bars[0], bars[2]], "1h", null)[0].closeToClose, null)
})
test("fixture ranks both ways for every exchange and aggregate", async () => {
  const report = await scan({ symbol: "BTC/USDT", fixture: true, interval: "15m", now })
  assert.equal(report.venues.length, exchanges.length)
  assert.equal(report.errors.length, 0)
  for (const group of [...report.venues, report.aggregate]) {
    assert.equal(group.metrics.length, 6)
    assert.equal(group.liquidity[0], "europe-us")
    assert.equal(group.breakout[0], "asia-europe")
  }
  assert.equal(report.venues[0].metrics[0].bars, 7 * 9 * 4)
})
