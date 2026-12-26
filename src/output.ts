import type { scan } from "./scan.js"

type Report = Awaited<ReturnType<typeof scan>>
function rows(report: Report) {
  return [
    ...report.venues,
    { exchange: "aggregate", instrument: "mixed", warnings: [], ...report.aggregate },
  ].flatMap((v) =>
    v.metrics.map((m) => ({
      exchange: v.exchange,
      instrument: v.instrument,
      liquidityRank: v.liquidity.includes(m.window) ? v.liquidity.indexOf(m.window) + 1 : null,
      breakoutRank: v.breakout.indexOf(m.window) + 1,
      ...m,
      warnings: v.warnings.join(" / "),
    })),
  )
}
export function csv(report: Report) {
  const list = rows(report)
  if (!list.length) return ""
  return [Object.keys(list[0]).join(","), ...list.map((row) => Object.values(row).join(","))].join("\n")
}
function display(n: number | null, scale = 1) {
  return n === null ? "-" : (n * scale).toFixed(2)
}
export function table(report: Report) {
  const lines = [
    [
      "Exchange",
      "Pair",
      "UTC window",
      "Liq#",
      "Vol#",
      "Bars",
      "Range bp",
      "Vol x",
      "BBO bp",
      "Comp",
      "Park bp",
      "Park %/y",
      "C-C bp",
      "C-C %/y",
    ],
  ]
  for (const r of rows(report)) {
    lines.push([
      r.exchange,
      r.instrument,
      r.window,
      String(r.liquidityRank ?? "-"),
      String(r.breakoutRank),
      String(r.bars),
      display(r.rangeBps),
      display(r.volumeSurge),
      display(r.spreadBps),
      display(r.compression),
      display(r.parkinson, 10000),
      display(r.parkinsonAnnualized, 100),
      display(r.closeToClose, 10000),
      display(r.closeAnnualized, 100),
    ])
  }
  const widths = lines[0].map((_, i) => Math.max(...lines.map((line) => line[i].length)))
  return lines
    .map((line) =>
      line
        .map((v, i) => v.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n")
}
