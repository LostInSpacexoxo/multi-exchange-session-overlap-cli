import { SpotClient as Htx } from "@siebly/htx-api"
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api"
import { SpotClient as Kraken } from "@siebly/kraken-api"
import { MainClient as Binance } from "binance"
import { RestClientV2 as Bitget } from "bitget-api"
import { RestClientV5 as Bybit } from "bybit-api"
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api"
import { RestClient as Gate } from "gateio-api"
import { SpotClient as Kucoin } from "kucoin-api"
import { RestClient as Okx } from "okx-api"

export interface Credentials {
  key?: string
  secret: string
  pass?: string
  account?: string
}

// Internal test transport is restricted to loopback. No URL overrides from flags or environment.
export function clients(auth?: Credentials, baseUrl?: string) {
  if (baseUrl && !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl)) throw new Error("Expected local test server")
  const network = { timeout: 10000, maxRedirects: 0, proxy: false as const }
  const common = { apiKey: auth?.key, apiSecret: auth?.secret, baseUrl }
  return {
    gateio: () => new Gate(common, network),
    kucoin: () => new Kucoin({ ...common, apiPassphrase: auth?.pass }, network),
    coinbase: () => new Coinbase(common, network),
    hyperliquid: () => new Hyperliquid({ privateKey: auth?.secret, baseUrl }, network),
    kraken: () => new Kraken(common, network),
    htx: () => new Htx(common, network),
    binance: () => new Binance({ api_key: auth?.key, api_secret: auth?.secret, baseUrl }, network),
    bybit: () => new Bybit({ key: auth?.key, secret: auth?.secret, baseUrl }, network),
    okx: () => new Okx({ ...common, apiPass: auth?.pass }, network),
    bitget: () => new Bitget({ ...common, apiPass: auth?.pass }, network),
  }
}
