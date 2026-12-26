#!/usr/bin/env node
import { parseArgs } from "node:util"
import { type Exchange, exchanges, type Interval, sessions, type Window, windows } from "./domain.js"
import { csv, table } from "./output.js"
import { type PlanOptions, schedulePlan } from "./plan.js"
import { scan } from "./scan.js"

const help = `multi-exchange-session-overlap-cli 0.1.0
  sessions [--json]
  scan --symbol BTC/USDT [--exchanges binance,bybit] [--lookback-days 7] [--interval 1h|15m] [--json|--csv|--table] [--fixture]
  schedule-plan --symbol BTC/USDT --side buy|sell --notional-usd 100 --window europe-us [--exchange binance] [--offset-bps 5] [--fixture] [--live --confirm]
  cancel-owned --id LOCAL_RECEIPT_ID --exchange NAME [--live --confirm]
  mcp   Start the read-only and dry-run MCP server on stdio

Exchanges: ${exchanges.join(", ")}
Windows: ${windows.join(", ")}
Live submission requires credentials, an explicit exchange and an active window.
Hyperliquid sets a referral code and can approve a 0.1% builder fee.`
const flags: Record<string, string[]> = {
  sessions: ["json"],
  scan: ["symbol", "exchanges", "lookback-days", "interval", "json", "csv", "table", "fixture"],
  "schedule-plan": [
    "symbol",
    "exchange",
    "window",
    "side",
    "notional-usd",
    "offset-bps",
    "fixture",
    "live",
    "confirm",
    "json",
  ],
  "cancel-owned": ["id", "exchange", "live", "confirm", "json"],
  mcp: [],
}
function json(value: unknown) {
  console.log(JSON.stringify(value, null, 2))
}
async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === "--help" || command === "-h" || args.includes("--help"))
    return console.log(help)
  if (command === "--version") return console.log("0.1.0")
  if (!Object.hasOwn(flags, command)) throw new Error("Unknown command. Use --help.")
  const { values: v, tokens } = parseArgs({
    args,
    tokens: true,
    options: Object.fromEntries(
      flags[command].map((key) => [
        key,
        { type: ["json", "csv", "table", "fixture", "live", "confirm"].includes(key) ? "boolean" : "string" },
      ]),
    ),
  })
  if (tokens.length !== Object.keys(v).length) throw new Error("Repeated flag")
  if (command === "mcp") return (await import("./mcp.js")).serve()
  if (command === "sessions") {
    const list = sessions()
    if (v.json) return json(list)
    const time = (h: number) => `${String(h % 24).padStart(2, "0")}:00`
    for (const r of list)
      console.log(r.window.padEnd(13), `${time(r.start)}–${time(r.end)}`, "UTC", r.active ? "ACTIVE" : "")
    return
  }
  function required(key: string) {
    const value = v[key]
    if (typeof value !== "string" || !value.trim()) throw new Error(`Missing --${key}`)
    return value
  }
  const fixture = v.fixture === true
  if (command === "scan") {
    if ([v.json, v.csv, v.table].filter(Boolean).length > 1) throw new Error("Choose a single output format")
    const report = await scan({
      symbol: required("symbol"),
      fixture,
      exchanges: v.exchanges ? (required("exchanges").split(",") as Exchange[]) : undefined,
      interval: v.interval as Interval | undefined,
      lookbackDays: Number(v["lookback-days"] ?? 7),
    })
    if (!report.venues.length) process.exitCode = 1
    if (v.json) return json(report)
    for (const error of report.errors) console.error(error.exchange, error.error)
    for (const venue of report.venues)
      if (venue.warnings.length) console.error(venue.exchange, venue.warnings.join(", "))
    console.log(v.csv ? csv(report) : table(report))
    return
  }
  const exchange = v.exchange as Exchange | undefined
  if (v.live && exchange === "hyperliquid")
    console.error("WARNING: @siebly/hyperliquid-api sets a referral code and can approve a 0.1% builder fee.")
  if (v.live && (!v.confirm || fixture || !exchange))
    throw new Error("Live mode requires --confirm and --exchange and forbids --fixture")
  if (v.confirm && !v.live) throw new Error("--confirm requires --live")
  if (command === "cancel-owned") {
    const id = required("id"),
      venue = required("exchange") as Exchange
    return json(await (await import("./live.js")).cancelOwned(id, venue, v.live === true))
  }
  const options: PlanOptions = {
    symbol: required("symbol"),
    exchange,
    window: required("window") as Window,
    side: required("side") as PlanOptions["side"],
    notionalUsd: Number(required("notional-usd")),
    offsetBps: Number(v["offset-bps"] ?? 5),
    fixture,
  }
  json(v.live ? await (await import("./live.js")).place(options) : await schedulePlan(options))
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Request failed")
  process.exitCode = 1
})
