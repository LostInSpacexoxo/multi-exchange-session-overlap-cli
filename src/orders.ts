import { type Credentials, clients } from "./clients.js"
import type { Exchange } from "./domain.js"
export type Side = "buy" | "sell"
export function order(
  exchange: Exchange,
  instrument: string,
  side: Side,
  price: string,
  size: string,
  account = "<HTX_ACCOUNT_ID>",
) {
  const symbol = instrument.replace("/", ""),
    instId = instrument.replace("/", "-"),
    buy = side === "buy"
  switch (exchange) {
    case "gateio":
      return {
        exchange,
        method: "submitSpotOrder",
        payload: {
          currency_pair: instrument.replace("/", "_"),
          account: "spot",
          side,
          type: "limit",
          amount: size,
          price,
          time_in_force: "gtc",
        },
      } as const
    case "kucoin":
      return {
        exchange,
        method: "submitHFOrder",
        payload: { symbol: instId, side, type: "limit", price, size, timeInForce: "GTC" },
      } as const
    case "coinbase":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          product_id: instId,
          side: buy ? "BUY" : "SELL",
          order_configuration: { limit_limit_gtc: { base_size: size, limit_price: price } },
        },
      } as const
    case "hyperliquid":
      return {
        exchange,
        method: "submitOrder" as const,
        payload: {
          orders: [
            { a: instrument, b: buy, p: price, s: size, r: false, t: { limit: { tif: "Gtc" as const } } },
          ],
        },
      }
    case "kraken":
      return {
        exchange,
        method: "submitOrder",
        payload: { pair: symbol, type: side, ordertype: "limit", volume: size, price },
      } as const
    case "htx":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          symbol: symbol.toLowerCase(),
          "account-id": account,
          type: buy ? "buy-limit" : "sell-limit",
          amount: size,
          price,
        },
      } as const
    case "binance":
      return {
        exchange,
        method: "submitNewOrder",
        payload: {
          symbol,
          side: buy ? "BUY" : "SELL",
          type: "LIMIT",
          timeInForce: "GTC",
          quantity: size,
          price,
        },
      } as const
    case "bybit":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          category: "spot",
          symbol,
          side: buy ? "Buy" : "Sell",
          orderType: "Limit",
          timeInForce: "GTC",
          qty: size,
          price,
        },
      } as const
    case "okx":
      return {
        exchange,
        method: "submitOrder",
        payload: { instId, tdMode: "cash", side, ordType: "limit", sz: size, px: price },
      } as const
    case "bitget":
      return {
        exchange,
        method: "spotSubmitOrder",
        payload: { symbol, side, orderType: "limit", force: "gtc", size, price },
      } as const
  }
}
export type Order = ReturnType<typeof order>

function receipt(id: unknown) {
  if (
    (typeof id !== "string" && !Number.isSafeInteger(id)) ||
    !/^[-a-zA-Z0-9_]{1,128}$/.test(String(id)) ||
    id === 0 ||
    id === "0"
  )
    throw new Error("Invalid order receipt")
  return String(id)
}
export async function submit(request: Order, auth: Credentials, baseUrl?: string) {
  const sdk = clients(auth, baseUrl)
  // Pass a copy since SDKs can add attributed order IDs in place.
  const { exchange, payload: p } = structuredClone(request)
  switch (exchange) {
    case "gateio":
      return receipt((await sdk.gateio().submitSpotOrder(p)).id)
    case "kucoin": {
      const r = await sdk.kucoin().submitHFOrder(p)
      return receipt(r.code === "200000" && r.data.orderId)
    }
    case "coinbase": {
      const r = await sdk.coinbase().submitOrder(p)
      return receipt(r.success && r.success_response?.order_id)
    }
    case "hyperliquid": {
      const r = await sdk.hyperliquid().submitOrder(p)
      if (r.status === "ok") {
        const status = r.response.data.statuses[0]
        if ("resting" in status) return receipt(status.resting.oid)
        if ("filled" in status) return receipt(status.filled.oid)
      }
      throw new Error("No order receipt")
    }
    case "kraken": {
      const r = await sdk.kraken().submitOrder(p)
      return receipt(!r.error.length && r.result.txid[0])
    }
    case "htx": {
      const r = await sdk.htx().submitOrder(p)
      return receipt(r.status === "ok" && r.data)
    }
    case "binance":
      return receipt((await sdk.binance().submitNewOrder(p)).orderId)
    case "bybit": {
      const r = await sdk.bybit().submitOrder(p)
      return receipt(r.retCode === 0 && r.result.orderId)
    }
    case "okx": {
      const [r] = await sdk.okx().submitOrder(p)
      return receipt(r.sCode === "0" && r.ordId)
    }
    case "bitget": {
      const r = await sdk.bitget().spotSubmitOrder(p)
      return receipt(r.code === "00000" && r.data.orderId)
    }
  }
}

export async function cancel(
  exchange: Exchange,
  instrument: string,
  orderId: string,
  auth: Credentials,
  baseUrl?: string,
) {
  receipt(orderId)
  const sdk = clients(auth, baseUrl),
    symbol = instrument.replace("/", ""),
    instId = instrument.replace("/", "-")
  switch (exchange) {
    case "gateio": {
      const r = await sdk
        .gateio()
        .cancelSpotOrder({ order_id: orderId, currency_pair: instrument.replace("/", "_") })
      return r.id === orderId && r.status === "cancelled"
    }
    case "kucoin": {
      const r = await sdk.kucoin().cancelHFOrder({ orderId, symbol: instId })
      return r.code === "200000" && r.data.orderId === orderId
    }
    case "coinbase": {
      const [r] = (await sdk.coinbase().cancelOrders({ order_ids: [orderId] })).results
      return r.success && r.order_id === orderId
    }
    case "hyperliquid": {
      if (!Number.isSafeInteger(+orderId)) return false
      const r = await sdk.hyperliquid().cancelOrders({ cancels: [{ a: instrument, o: +orderId }] })
      return r.status === "ok" && r.response.data.statuses[0] === "success"
    }
    case "kraken": {
      const r = await sdk.kraken().cancelOrder({ txid: orderId })
      return !r.error.length && r.result.count === 1 && !r.result.pending
    }
    case "htx": {
      const r = await sdk.htx().cancelOrderById({ orderId })
      return r.status === "ok" && r.data === orderId
    }
    case "binance": {
      const r = await sdk.binance().cancelOrder({ symbol, orderId })
      return String(r.orderId) === orderId && r.status === "CANCELED"
    }
    case "bybit": {
      const r = await sdk.bybit().cancelOrder({ category: "spot", symbol, orderId })
      return r.retCode === 0 && r.result.orderId === orderId
    }
    case "okx": {
      const [r] = await sdk.okx().cancelOrder({ instId, ordId: orderId })
      return r.sCode === "0" && r.ordId === orderId
    }
    case "bitget": {
      const r = await sdk.bitget().spotCancelOrder({ symbol, orderId })
      return r.code === "00000" && r.data.orderId === orderId
    }
  }
}

// A cancellation acknowledgement may arrive before the matching engine acts.
// Only an authoritative final state on this exact order frees an outstanding slot.
export async function closed(
  exchange: Exchange,
  instrument: string,
  orderId: string,
  auth: Credentials,
  baseUrl?: string,
) {
  receipt(orderId)
  const sdk = clients(auth, baseUrl),
    symbol = instrument.replace("/", ""),
    instId = instrument.replace("/", "-")
  switch (exchange) {
    case "gateio": {
      const r = await sdk
        .gateio()
        .getSpotOrder({ order_id: orderId, currency_pair: instrument.replace("/", "_") })
      return r.id === orderId && ["closed", "cancelled"].includes(r.status ?? "")
    }
    case "kucoin": {
      const r = await sdk.kucoin().getHFOrderDetailsByOrderId({ orderId, symbol: instId })
      return r.code === "200000" && r.data.id === orderId && r.data.active === false
    }
    case "coinbase": {
      const { order: r } = await sdk.coinbase().getOrder({ order_id: orderId })
      return r.order_id === orderId && ["FILLED", "CANCELLED", "EXPIRED", "FAILED"].includes(r.status)
    }
    case "hyperliquid": {
      const r = await sdk.hyperliquid().getOrderStatus({ oid: orderId })
      return (
        r.status === "order" &&
        String(r.order.order.oid) === orderId &&
        ["filled", "canceled", "rejected"].includes(r.order.status)
      )
    }
    case "kraken": {
      const r = await sdk.kraken().getOrders({ txid: orderId })
      return !r.error.length && ["closed", "canceled", "expired"].includes(r.result[orderId].status)
    }
    case "htx": {
      const r = await sdk.htx().getOrder({ orderId })
      return (
        r.status === "ok" &&
        String(r.data.id) === orderId &&
        ["filled", "partial-canceled", "canceled"].includes(r.data.state)
      )
    }
    case "binance": {
      const r = await sdk.binance().getOrder({ symbol, orderId })
      return (
        String(r.orderId) === orderId &&
        ["FILLED", "CANCELED", "EXPIRED", "REJECTED", "EXPIRED_IN_MATCH"].includes(r.status)
      )
    }
    case "bybit": {
      const r = await sdk.bybit().getHistoricOrders({ category: "spot", symbol, orderId })
      return (
        r.retCode === 0 &&
        r.result.list.some(
          (x) =>
            x.orderId === orderId &&
            ["Cancelled", "Filled", "PartiallyFilledCanceled", "Rejected"].includes(x.orderStatus),
        )
      )
    }
    case "okx": {
      const [r] = await sdk.okx().getOrderDetails({ instId, ordId: orderId })
      return r.ordId === orderId && ["filled", "canceled", "mmp_canceled"].includes(r.state)
    }
    case "bitget": {
      const r = await sdk.bitget().getSpotOrder({ orderId })
      return (
        r.code === "00000" &&
        r.data.some((x) => x.orderId === orderId && ["filled", "cancelled", "canceled"].includes(x.status))
      )
    }
  }
}
