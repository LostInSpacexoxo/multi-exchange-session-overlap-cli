import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { exchanges, sessions, windows } from "./domain.js"
import { schedulePlan } from "./plan.js"
import { scan } from "./scan.js"

function result(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }] }
}
export async function serve() {
  const server = new McpServer({ name: "multi-exchange-session-overlap-cli", version: "0.1.0" })
  const common = { symbol: z.string(), fixture: z.boolean().optional() }
  server.registerTool(
    "sessions",
    { description: "UTC windows and current activity", inputSchema: z.strictObject({}) },
    async () => result(sessions()),
  )
  server.registerTool(
    "scan",
    {
      description: "Rank windows using keyless spot data",
      inputSchema: z.strictObject({
        ...common,
        interval: z.enum(["1h", "15m"]).optional(),
        exchanges: z.array(z.enum(exchanges)).min(1).optional(),
        lookbackDays: z.number().int().min(1).max(30).optional(),
      }),
    },
    async (args) => result(await scan(args)),
  )
  server.registerTool(
    "schedule-plan",
    {
      description: "Dry-run limit template only",
      inputSchema: z.strictObject({
        ...common,
        exchange: z.enum(exchanges).optional(),
        side: z.enum(["buy", "sell"]),
        window: z.enum(windows),
        notionalUsd: z.number().positive().max(100),
        offsetBps: z.number().min(0).max(1000).optional(),
      }),
    },
    async (args) => result(await schedulePlan(args)),
  )
  await server.connect(new StdioServerTransport())
}
