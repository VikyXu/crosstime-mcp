#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, SERVER_VERSION } from "./server.js";

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "crosstime-mcp — CrossTime AI MCP server (stdio)\n\nUsage: npx -y crosstime-mcp\n\nTools: convert_time, find_best_meeting_times, check_timezone_overlap, get_crosstime_links\nDocs: https://crosstime.mesa-nova.com/?source=crosstime_mcp\n"
    );
    return;
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    process.stdout.write(SERVER_VERSION + "\n");
    return;
  }
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("crosstime-mcp failed to start:", err);
  process.exit(1);
});
