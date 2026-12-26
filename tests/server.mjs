import { generateKeyPairSync, randomBytes } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import { Socket } from "node:net"

export function credentials(exchange) {
  const random = () => randomBytes(32).toString("base64")
  const secret =
    exchange === "coinbase"
      ? generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "sec1", format: "pem" })
      : exchange === "hyperliquid"
        ? `0x${randomBytes(32).toString("hex")}`
        : random()
  return { secret, key: randomBytes(16).toString("hex"), pass: random(), account: "42" }
}
export async function server(t, respond) {
  const connect = Socket.prototype.connect
  t.mock.method(Socket.prototype, "connect", function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0]
    if (options.host !== "127.0.0.1") throw new Error("External network blocked")
    return connect.apply(this, args)
  })
  const calls = []
  const listener = createServer(async (req, res) => {
    let raw = ""
    for await (const chunk of req) raw += chunk
    const url = new URL(req.url, "http://localhost")
    const body = raw.startsWith("{") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))
    const call = {
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
      method: req.method,
      headers: req.headers,
    }
    calls.push(call)
    const result = respond(call)
    res.writeHead(result === undefined ? 404 : 200, { "Content-Type": "application/json" })
    res.end(JSON.stringify(result ?? {}))
  })
  listener.listen(0, "127.0.0.1")
  await once(listener, "listening")
  t.after(() => listener.close())
  return { calls, baseUrl: `http://127.0.0.1:${listener.address().port}` }
}
export const meta = {
  allPerpMetas: [{ universe: [] }],
  perpDexs: [null],
  spotMeta: {
    tokens: [
      { index: 0, name: "USDC", szDecimals: 2 },
      { index: 1, name: "UBTC", szDecimals: 5 },
    ],
    universe: [{ index: 1, tokens: [1, 0], name: "@1" }],
  },
}
