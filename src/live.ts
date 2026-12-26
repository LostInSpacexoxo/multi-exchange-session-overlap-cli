import { homedir } from "node:os"
import { join } from "node:path"
import type { Credentials } from "./clients.js"
import { type Exchange, exchanges, occurrence, pair } from "./domain.js"
import { Journal } from "./journal.js"
import { cancel, submit } from "./orders.js"
import { type PlanOptions, prepare } from "./plan.js"

function credentials(exchange: Exchange): Credentials {
  if (!exchanges.includes(exchange)) throw new Error("Unknown exchange")
  const required = (field: string) => {
    const name = `${exchange.toUpperCase()}_${field}`
    const value = process.env[name]
    if (!value?.trim()) throw new Error(`Missing ${name}`)
    return value
  }
  if (exchange === "hyperliquid") return { secret: required("PRIVATE_KEY") }
  return {
    key: required("API_KEY"),
    secret: required("API_SECRET"),
    pass: ["kucoin", "okx", "bitget"].includes(exchange) ? required("API_PASSPHRASE") : undefined,
    account: exchange === "htx" ? required("ACCOUNT_ID") : undefined,
  }
}

function journal() {
  return new Journal(join(homedir(), ".multi-exchange-session-overlap-cli"))
}
export async function place(options: PlanOptions) {
  const exchange = options.exchange
  if (options.fixture || !exchange || options.now !== undefined)
    throw new Error("Live orders require an explicit exchange and current public data")
  if (exchange === "hyperliquid" && pair(options.symbol, exchange) !== options.symbol.toUpperCase())
    throw new Error("Specify the exact Hyperliquid spot pair, e.g. UBTC/USDC")
  const now = Date.now()
  if (occurrence(options.window, now).start > now) throw new Error("Outside selected window")
  const auth = credentials(exchange)
  const plan = await prepare({ ...options, now }, auth.account)
  const db = journal()
  try {
    if (Date.now() >= plan.end) throw new Error("Window closed")
    const id = db.reserve(exchange, plan.instrument, plan.notionalUsd)
    try {
      const sent = Date.now()
      if (sent < plan.start || sent >= plan.end) throw new Error("Window closed")
      const orderId = await submit(plan.request, auth)
      db.record(id, exchange, plan.instrument, orderId, auth)
      return {
        dryRun: false,
        id,
        orderId,
        exchange,
        instrument: plan.instrument,
        price: plan.price,
        size: plan.size,
      }
    } catch {
      throw new Error(`Order unconfirmed. Reservation retained. Reconcile before retrying. ID ${id}`)
    }
  } finally {
    db.close()
  }
}

export async function cancelOwned(id: string, exchange: Exchange, live: boolean) {
  const auth = credentials(exchange)
  const db = journal()
  try {
    const { orderId, instrument } = db.owned(id, exchange, auth)
    if (live) {
      const accepted = await cancel(exchange, instrument, orderId, auth).catch(() => false)
      if (!accepted) throw new Error("Cancel unconfirmed. Receipt retained.")
      db.cancelled(id)
    }
    return { dryRun: !live, id, exchange, orderId, instrument, action: "cancel" }
  } finally {
    db.close()
  }
}
