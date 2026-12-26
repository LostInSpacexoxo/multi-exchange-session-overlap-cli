# Session overlap v0.1.0

## Goal
Find recurring UTC trading windows from public candles and quotes across ten Siebly SDKs. Provide an ESM API, CLI and read-only/dry-run MCP tools.

## Decisions
- Use closed bars and half-open UTC windows. Count overlap bars in both parent sessions. Compare activity to the all-hours baseline. Label live spread snapshots separately from historical estimates. Isolate venue errors.
- Use spot markets where available and explicitly identify differing instruments. Keep SDK attribution defaults. Use market rules for order precision and verify signed requests locally.
- Generate a template for the current or next occurrence. A live invocation submits only during the selected window with explicit confirmation and credentials. No background scheduler. Reserve risk durably before sending, retain uncertain submissions, and cancel only receipted orders under the same identity. After cancellation, check the venue order status and release capacity only for confirmed terminal orders, including fills.
- Limit orders to $100 each, $250 per rolling hour, $500 per UTC day and three outstanding reservations across the local journal.

## Acceptance and tests
- Deterministic fixtures and offline tests cover metrics, rankings, boundary times, CLI formats, ESM, MCP, order safety, and real public and signed SDK calls to local HTTP mocks for all venues.
- Provide gated keyless smoke tests, documentation including Hyperliquid referral and potential 0.1% builder fee, MIT license, and an isolated pack/install/consumer check.
- Run typecheck, build, lint, offline tests, package verification, and the negative live gate. No production calls.
