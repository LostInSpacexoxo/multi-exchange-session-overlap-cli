# multi-exchange-session-overlap-cli

```sh
npm install multi-exchange-session-overlap-cli
npx multi-exchange-session-overlap-cli sessions
npx multi-exchange-session-overlap-cli scan --symbol BTC/USDT --fixture
```

Install from GitHub with `npm install github:LostInSpacexoxo/multi-exchange-session-overlap-cli`. Use Node.js 24 or newer. The CLI and typed ESM library compare spot trading windows using public candles and the current best bid and offer (BBO). Plans default to dry runs.

## Keyless scans

```sh
npx multi-exchange-session-overlap-cli scan --symbol BTC/USDT --lookback-days 7 --interval 1h --table
npx multi-exchange-session-overlap-cli scan --symbol BTC/USDT --exchanges binance,bybit,okx --interval 15m --json
npx multi-exchange-session-overlap-cli scan --symbol ETH/USDT --fixture --csv
```

Use `--fixture` for synthetic offline data. The default scan requests seven days of hourly bars from all ten venues. Choose 1–30 days and either `1h` or `15m`. JSON includes the effective instrument, BBO, bar counts, warnings, failures and ordered window lists. CSV and table output include rank columns, with diagnostics on stderr. A scan fails if no venue has usable bars. Short histories and unavailable quotes are flagged. A venue without a valid BBO can still contribute volatility metrics.

| Exchange flag | SDK | Spot symbol example |
| --- | --- | --- |
| gateio | gateio-api | BTC_USDT |
| kucoin | kucoin-api | BTC-USDT |
| coinbase | coinbase-api | BTC-USDT |
| hyperliquid | @siebly/hyperliquid-api | UBTC/USDC |
| kraken | @siebly/kraken-api | XBTUSDT |
| htx | @siebly/htx-api | btcusdt |
| binance | binance | BTCUSDT |
| bybit | bybit-api | BTCUSDT |
| okx | okx-api | BTC-USDT |
| bitget | bitget-api | BTCUSDT |

Hyperliquid maps BTC and ETH to UBTC and UETH, and USDT to USDC. These are different assets. Limit the exchange list for like-for-like comparisons. Instruments, geographic availability and history limits vary. Kraken returns up to 720 recent candles and HTX up to 2,000, including the forming candle.

## Reading the results

`sessions` marks every active window. All hours are fixed UTC with inclusive starts and exclusive ends. Parent sessions include overlap bars. No daylight saving offsets apply.

| Window | UTC |
| --- | --- |
| asia | 00:00–09:00 |
| europe | 07:00–16:00 |
| us | 13:00–22:00 |
| asia-europe | 07:00–09:00 |
| europe-us | 13:00–16:00 |
| off-peak | 22:00–00:00 |

- Bars use their opening timestamp. Scans drop malformed, duplicate and still-forming bars. JSON timestamps are Unix milliseconds.
- Parkinson volatility is the root mean square of log(high/low) divided by √(4 ln 2). Close-to-close volatility is the root mean square of log returns from the immediately preceding bar, skipping gaps. Both are fractions per bar in JSON and CSV. Annualization multiplies by √(365 × bars per day). The table shows basis points per bar and annual percentages.
- Range is the mean of (high − low) / open in basis points. Volume surge divides mean base volume per window bar by mean bar volume across all 24 hours of the sampled days.
- Spread is (ask − bid) / midpoint in basis points. Compression is 100 × range / (range + spread), or zero if both vanish. A higher score means a smaller current spread relative to typical movement. The same snapshot applies to every window on a venue. It cannot reveal historical spreads.
- Liquidity rank sorts volume surge / (1 + range bps + spread bps) descending. Breakout rank sorts Parkinson volatility descending. Rank 1 is highest. Aggregates average each available metric or score equally across venues and sum bar counts. Missing values are excluded. These heuristics do not predict fills, impact or future returns.

## Schedule a limit template

```sh
npx multi-exchange-session-overlap-cli schedule-plan --symbol BTC/USDT --side buy --notional-usd 100 --window europe-us --exchange binance --offset-bps 5 --fixture
```

Remove `--fixture` to fetch the current BBO and venue increments without credentials. A dry run defaults to Binance. The plan includes the active or next window, size, price and exact SDK method arguments. HTX uses an account placeholder until live execution. SDKs add their own attribution, identifiers and signatures at submission. Fixture prices and increments are illustrative.

Buys start below the bid and sells above the ask by the selected offset (default 5 bps, allowed 0–1,000). Prices round away from the spread and sizes round down. Plans assume USD, USDC and USDT at parity. Caps apply to requested quote notional before fees. A limit order can execute immediately if prices move.

**Hyperliquid live notice.** `@siebly/hyperliquid-api` sets a referral code and can approve a **0.1% builder fee**. The SDK attempts referral on trading actions including cancellation. With a main wallet it can request builder approval in the background. It adds its builder code after approval is confirmed. Specify the exact spot pair such as `UBTC/USDC` for live submission.

### Opting into live execution

Schedule the command externally for the desired UTC window. The CLI submits once only when invoked inside the window with an explicit `--exchange`, both `--live --confirm` flags, and environment credentials. Fixtures are forbidden. There is no background timer or automatic cancellation. **Good-till-cancelled orders can remain open after the window ends.** Repeated invocations can submit separate orders.

Use the uppercase exchange flag as the environment prefix, e.g. `BINANCE_API_KEY` and `BINANCE_API_SECRET`. Keep credentials out of arguments and files.

- All except Hyperliquid require `<EXCHANGE>_API_KEY` and `<EXCHANGE>_API_SECRET`. Coinbase uses an Advanced Trade key name and PEM private key.
- KuCoin, OKX and Bitget also require `<EXCHANGE>_API_PASSPHRASE`. HTX also needs `HTX_ACCOUNT_ID`.
- Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY` only.

SQLite reserves each request before submission under `~/.multi-exchange-session-overlap-cli/orders.sqlite`. Limits across this journal are $100 per order, $250 per rolling hour, $500 per UTC day and three pending or open orders. Cancellations do not refund spending budgets. Separate machines or home directories do not share limits. Protect the journal and use a single persistent home directory.

Use the **local** `id` from the receipt to preview cancellation with the original credentials.

```sh
npx multi-exchange-session-overlap-cli cancel-owned --exchange binance --id "$RECEIPT_ID"
```

Add both live flags to send the cancellation. A receipt is bound to the credentials, instrument, exchange and venue order ID. The journal stores a keyed proof and no credentials. Unconfirmed submissions retain pending capacity and cannot be cancelled by guessing an exchange ID. Reconcile uncertain outcomes directly with the venue before retrying. After a live cancellation attempt, the CLI checks final order status through the SDK. Filled or cancelled orders release their slot only after this check. If status is still pending, check the venue and repeat the command. The CLI does not monitor fills in the background.

## Typed ESM and MCP

```ts
import { scan, schedulePlan, sessions } from "multi-exchange-session-overlap-cli"

const report = await scan({ symbol: "BTC/USDT", interval: "15m", fixture: true })
console.log(sessions(), report.aggregate.liquidity)
const plan = await schedulePlan({
  symbol: "BTC/USDT", side: "sell", window: "asia-europe",
  exchange: "kucoin", notionalUsd: 50, fixture: true
})
console.log(plan.request)
```

Run `npx multi-exchange-session-overlap-cli mcp` as a stdio MCP server. Tools are `sessions`, `scan` and `schedule-plan`. Use camelCase JSON fields as in the ESM example. The public ESM and MCP interfaces offer analytics and dry runs only.

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests use fixtures, loopback HTTP and ephemeral signing material. Package verification installs a packed archive in a temporary consumer project. The optional `RUN_LIVE_TESTS=1 npm run test:live` smoke check uses only public market data and exits unsuccessfully if any venue fails. Without the gate it refuses to run.

MIT licensed.
