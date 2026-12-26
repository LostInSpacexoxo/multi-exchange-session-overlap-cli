import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { scan, schedulePlan } from "multi-exchange-session-overlap-cli"

const run = (...args) =>
  spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", env: {}, timeout: 15000 })
const plan = [
  "schedule-plan",
  "--symbol",
  "BTC/USDT",
  "--notional-usd",
  "100",
  "--side",
  "buy",
  "--window",
  "asia",
]
test("ESM entry and CLI return comparable reports", async () => {
  const args = ["scan", "--symbol", "BTC/USDT", "--fixture", "--exchanges", "htx,okx"]
  const report = JSON.parse(run(...args, "--json").stdout)
  assert.equal(report.venues.length, 2)
  assert.deepEqual(
    report.aggregate,
    (await scan({ symbol: report.symbol, fixture: true, exchanges: ["htx", "okx"], now: report.end }))
      .aggregate,
  )
  const csv = run(...args, "--csv")
    .stdout.trim()
    .split("\n")
  assert.equal(csv.length, 19)
  assert.match(csv[0], /liquidityRank,breakoutRank/)
  assert.match(run(...args, "--table").stdout, /aggregate.*europe-us/)
  assert.equal(run(...args, "--csv", "--table").status, 1)
  assert.match(run("sessions").stdout, /ACTIVE/)
  assert.equal(JSON.parse(run("sessions", "--json").stdout).length, 6)
  const template = JSON.parse(run(...plan, "--fixture").stdout)
  assert.equal(template.dryRun, true)
  assert.deepEqual(template.request, (await schedulePlan({ ...template, fixture: true })).request)
})
test("CLI fails closed before live calls and discloses Hyperliquid fees", () => {
  const missing = run(...plan, "--exchange", "hyperliquid", "--live")
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /referral code.*0\.1% builder fee/)
  assert.match(missing.stderr, /--confirm/)
  assert.equal(run(...plan, "--exchange", "binance", "--fixture", "--live", "--confirm").status, 1)
  assert.equal(run(...plan, "--live", "--confirm").status, 1)
  assert.equal(run(...plan, "--fixture", "--notional-usd", "101").status, 1)
  assert.match(
    run("cancel-owned", "--exchange", "binance", "--id", "123", "--live", "--confirm").stderr,
    /Missing BINANCE_API_KEY/,
  )
})
test("MCP stdio exposes sessions, scan and strictly dry plans", async (t) => {
  const client = new Client({ name: "test", version: "1" })
  const transport = new StdioClientTransport({ command: process.execPath, args: ["dist/cli.js", "mcp"] })
  await client.connect(transport)
  t.after(() => client.close())
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    "scan",
    "schedule-plan",
    "sessions",
  ])
  const call = (name, args) => client.callTool({ name, arguments: args })
  const data = async (name, args) => JSON.parse((await call(name, args)).content[0].text)
  assert.equal((await data("sessions", {})).length, 6)
  const args = { symbol: "BTC/USDT", fixture: true }
  assert.equal((await data("scan", args)).venues.length, 10)
  const trade = { ...args, side: "sell", window: "asia", notionalUsd: 50 }
  assert.equal((await data("schedule-plan", trade)).dryRun, true)
  assert.equal((await call("schedule-plan", { ...trade, live: true })).isError, true)
})
