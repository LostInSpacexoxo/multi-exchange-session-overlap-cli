import { createHmac, randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { Credentials } from "./clients.js"
import { day, type Exchange } from "./domain.js"
import { cents } from "./plan.js"

function proof(auth: Credentials, exchange: Exchange, instrument: string, id: string, orderId: string) {
  return createHmac("sha256", auth.secret)
    .update(JSON.stringify([auth.key, auth.pass, auth.account, exchange, instrument, id, orderId]))
    .digest("hex")
}
export class Journal {
  private db: DatabaseSync
  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(directory, "orders.sqlite"))
    this.db.exec(`PRAGMA busy_timeout=5000;
PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, created INTEGER NOT NULL, cents INTEGER NOT NULL CHECK(cents BETWEEN 1 AND 10000),
 exchange TEXT NOT NULL, instrument TEXT NOT NULL, orderId TEXT, proof TEXT,
 state TEXT NOT NULL CHECK(state IN ('pending','open','cancelled'))
) STRICT;`)
  }
  reserve(exchange: Exchange, instrument: string, usd: number, now = Date.now()) {
    const amount = cents(usd),
      id = randomUUID()
    this.db.exec("BEGIN IMMEDIATE")
    try {
      const usage = this.db
        .prepare(`SELECT
 count(*) FILTER(WHERE state!='cancelled') AS outstanding,
 coalesce(sum(cents) FILTER(WHERE created>?),0) AS hourly,
 coalesce(sum(cents) FILTER(WHERE created>=?),0) AS daily
 FROM orders`)
        .get(now - 3600000, Math.floor(now / day) * day)
      if (
        !usage ||
        Number(usage.outstanding) >= 3 ||
        Number(usage.hourly) + amount > 25000 ||
        Number(usage.daily) + amount > 50000
      )
        throw new Error("Risk cap reached ($250/hour, $500/UTC day, 3 open or pending)")
      this.db
        .prepare("INSERT INTO orders(id,created,cents,exchange,instrument,state) VALUES(?,?,?,?,?,'pending')")
        .run(id, now, amount, exchange, instrument)
      this.db.exec("COMMIT")
      return id
    } catch (e) {
      this.db.exec("ROLLBACK")
      throw e
    }
  }
  record(id: string, exchange: Exchange, instrument: string, orderId: string, auth: Credentials) {
    const tag = proof(auth, exchange, instrument, id, orderId)
    const result = this.db
      .prepare(
        "UPDATE orders SET orderId=?,proof=?,state='open' WHERE id=? AND exchange=? AND instrument=? AND state='pending'",
      )
      .run(orderId, tag, id, exchange, instrument)
    if (!result.changes) throw new Error("Missing reservation")
  }
  owned(id: string, exchange: Exchange, auth: Credentials) {
    const row = this.db
      .prepare("SELECT instrument,orderId,proof FROM orders WHERE id=? AND exchange=? AND state='open'")
      .get(id, exchange)
    if (
      !row ||
      typeof row.instrument !== "string" ||
      typeof row.orderId !== "string" ||
      row.proof !== proof(auth, exchange, row.instrument, id, row.orderId)
    )
      throw new Error("No matching owned order")
    return { instrument: row.instrument, orderId: row.orderId }
  }
  cancelled(id: string) {
    this.db.prepare("UPDATE orders SET state='cancelled' WHERE id=? AND state='open'").run(id)
  }
  close() {
    this.db.close()
  }
}
