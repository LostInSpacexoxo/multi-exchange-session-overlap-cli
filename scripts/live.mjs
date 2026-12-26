if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Set RUN_LIVE_TESTS=1 to allow public exchange requests.")
  process.exit(1)
}
const { scan, exchanges } = await import("../dist/index.js")
const report = await scan({ symbol: "BTC/USDT", lookbackDays: 1 })
for (const exchange of exchanges) {
  const venue = report.venues.find((v) => v.exchange === exchange)
  if (venue?.quote) console.log(exchange, "PASS", venue.instrument, venue.barCount, "bars")
  else {
    console.log(exchange, "FAIL", venue ? "missing BBO" : "no usable candles")
    process.exitCode = 1
  }
}
