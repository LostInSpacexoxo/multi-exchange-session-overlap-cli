import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const dir = mkdtempSync(join(tmpdir(), "session-consumer-"))
const name = JSON.parse(readFileSync("package.json", "utf8")).name
const run = (bin, args, cwd = dir) =>
  execFileSync(bin, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
const forbidden = [
  /\/(?:workspace|home|Users|root|tmp|private|var\/folders|mnt|opt\/build)(?:\/|\b)|[A-Z]:[\\/]+Users[\\/]|file:\/\//i,
  /-----BEGIN [^-]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|npm_|sk-|xox[baprs]-|AKIA|ASIA)[A-Za-z0-9_-]{16,}/,
  /(?:api[_-]?(?:secret|key|passphrase)|password|private[_-]?key|token|secret)["']?\s*[:=]\s*["'][^"'\n]{8,}["']/i,
  /(?:Bearer\s+[\w.-]{16,}|0x[0-9a-f]{64}\b|https?:\/\/[^\s/]+:[^\s/]+@)/i,
]
try {
  const [packed] = JSON.parse(run("npm", ["pack", "--json", "--pack-destination", dir], process.cwd()))
  const tarball = join(dir, packed.filename)
  const paths = run("tar", ["-tzf", tarball]).trim().split("\n")
  assert.equal(paths.length, packed.files.length)
  for (const file of paths) {
    assert.match(file, /^package\/(?:dist\/[\w.-]+\.(?:js|d\.ts)|README\.md|LICENSE|package\.json)$/)
    const data = run("tar", ["-xOzf", tarball, file])
    for (const pattern of forbidden)
      assert.ok(!pattern.test(`${file}\n${data}`), `Private path or credential pattern in ${file}`)
  }
  console.log("Scanned", paths.length, "packed files")
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }))
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball])
  const cli = join(dir, "node_modules", ".bin", name)
  assert.match(run(cli, ["--help"]), /schedule-plan/)
  const consumer = `import { scan, sessions, schedulePlan, type Exchange, type Metric } from '${name}'
const exchange: Exchange = 'binance'
const report = await scan({ symbol: 'BTC/USDT', exchanges:[exchange], fixture:true })
const row: Metric = report.venues[0].metrics[0]
const plan = await schedulePlan({ symbol:'BTC/USDT', exchange, side:'buy', window:row.window, notionalUsd:100, fixture:true })
if (!plan.dryRun || sessions().length!==6 || plan.request.exchange!=='binance' || plan.request.payload.type!=='LIMIT') throw Error('Consumer failed')
`
  writeFileSync(join(dir, "consumer.mts"), consumer)
  run(process.execPath, ["consumer.mts"])
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "NodeNext",
    "--target",
    "ES2023",
    "consumer.mts",
  ])
  console.log("Installed CLI, ESM and strict TypeScript consumer passed")
} finally {
  rmSync(dir, { recursive: true, force: true })
}
