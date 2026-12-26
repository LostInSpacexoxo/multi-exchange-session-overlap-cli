import assert from "node:assert/strict"
import test from "node:test"
import { exchanges, pair } from "../dist/domain.js"
import { cancel, closed, order, submit } from "../dist/orders.js"
import { credentials, meta, server } from "./server.mjs"

const id = "1234"
const responses = {
  "/0/private/QueryOrders": { error: [], result: { [id]: { status: "closed" } } },
  "/api/v3/brokerage/orders/historical/1234": { order: { order_id: id, status: "CANCELLED" } },
  "/v1/order/orders/1234": { status: "ok", data: { id: +id, state: "canceled" } },
  "/v5/order/history": { retCode: 0, result: { list: [{ orderId: id, orderStatus: "Cancelled" }] } },
  "/api/v2/spot/trade/orderInfo": { code: "00000", data: [{ orderId: id, status: "filled" }] },
  "/spot/orders": { id },
  "/spot/orders/1234": { id, status: "cancelled" },
  "/api/v1/hf/orders": { code: "200000", data: { orderId: id } },
  "/api/v1/hf/orders/1234": { code: "200000", data: { orderId: id, id, active: false } },
  "/api/v3/brokerage/orders": { success: true, success_response: { order_id: id } },
  "/api/v3/brokerage/orders/batch_cancel": { results: [{ success: true, order_id: id }] },
  "/0/private/AddOrder": { error: [], result: { txid: [id] } },
  "/0/private/CancelOrder": { error: [], result: { count: 1 } },
  "/v1/order/orders/place": { status: "ok", data: id },
  "/v1/order/orders/1234/submitcancel": { status: "ok", data: id },
  "/api/v3/order": { orderId: +id, status: "CANCELED" },
  "/v5/order/create": { retCode: 0, result: { orderId: id } },
  "/v5/order/cancel": { retCode: 0, result: { orderId: id } },
  "/api/v5/trade/order": { code: "0", msg: "", data: [{ sCode: "0", ordId: id, state: "canceled" }] },
  "/api/v5/trade/cancel-order": { code: "0", msg: "", data: [{ sCode: "0", ordId: id, state: "canceled" }] },
  "/api/v2/spot/trade/place-order": { code: "00000", data: { orderId: id } },
  "/api/v2/spot/trade/cancel-order": { code: "00000", data: { orderId: id } },
}
function respond({ path, body }) {
  if (path === "/info")
    return {
      ...meta,
      orderStatus: { status: "order", order: { status: "canceled", order: { oid: +id } } },
      userRole: { role: "user" },
      maxBuilderFee: 100,
    }[body.type]
  if (path === "/exchange") {
    const type = body.action.type
    return {
      status: "ok",
      response: { type, data: { statuses: [type === "order" ? { resting: { oid: +id } } : "success"] } },
    }
  }
  return responses[path]
}
const signature = {
  gateio: "sign",
  kucoin: "kc-api-sign",
  coinbase: "authorization",
  kraken: "api-sign",
  bybit: "x-bapi-sign",
  okx: "ok-access-sign",
  bitget: "access-sign",
}
for (const name of exchanges)
  test(`${name} signs submit and cancel with original SDK attribution`, async (t) => {
    const { baseUrl, calls } = await server(t, respond)
    const instrument = pair("BTC/USDT", name)
    const auth = credentials(name)
    try {
      assert.equal(
        await submit(order(name, instrument, "buy", "50000", "0.001", auth.account), auth, baseUrl),
        id,
      )
      assert.equal(await cancel(name, instrument, id, auth, baseUrl), true)
      assert.equal(await closed(name, instrument, id, auth, baseUrl), true)
    } catch (e) {
      assert.fail([name, e.message ?? "SDK error", calls.map((c) => c.path)].join(" "))
    }
    const signed = calls.filter((r) => r.path !== "/info")
    for (const r of signed) {
      if (name === "hyperliquid") assert.ok(r.body.signature.r)
      else if (name === "htx") assert.ok(r.query.Signature)
      else if (name === "binance") assert.ok(r.query.signature || r.body.signature)
      else assert.ok(r.headers[signature[name]])
    }
    const { headers, body, query } = signed[0]
    switch (name) {
      case "gateio":
        assert.equal(headers["x-gate-channel-id"], "gateapinode")
        break
      case "kucoin":
        assert.equal(headers["kc-api-partner"], "NODESDK")
        assert.ok(headers["kc-api-partner-sign"])
        break
      case "coinbase":
        assert.match(body.client_order_id, /^cbnode/)
        break
      case "hyperliquid": {
        const actions = signed.map((r) => r.body.action)
        const action = (type) => actions.find((a) => a.type === type)
        assert.equal(action("setReferrer").code, "SIEBLY")
        assert.deepEqual(action("order").builder, { b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2", f: 100 })
        assert.equal(action("cancel").cancels[0].o, +id)
        break
      }
      case "kraken":
        assert.equal(body.broker, "AA56 N84G TOOP ELJQ")
        break
      case "htx":
        assert.equal(body.channel_code, "AA8568bd0c")
        break
      case "binance":
        assert.match(query.newClientOrderId ?? body.newClientOrderId, /^x-C5MUFJUJ/)
        break
      case "bybit":
        assert.equal(headers["x-referer"], "bybitapinode")
        break
      case "okx":
        assert.equal(body.tag, "159881cb7207BCDE")
        break
      case "bitget":
        assert.equal(headers["x-channel-api-code"], "hbnni")
        break
    }
  })
test("Hyperliquid attempts builder approval when the main wallet has none", async (t) => {
  const { calls, baseUrl } = await server(t, (r) => (r.body.type === "maxBuilderFee" ? 0 : respond(r)))
  await submit(
    order("hyperliquid", "UBTC/USDC", "sell", "50000", "0.001"),
    credentials("hyperliquid"),
    baseUrl,
  )
  const approval = calls.find((c) => c.body.action?.type === "approveBuilderFee")
  assert.equal(approval.body.action.maxFeeRate, "0.1%")
  assert.equal(approval.body.action.builder, "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2")
  assert.ok(approval.body.signature.r)
})
