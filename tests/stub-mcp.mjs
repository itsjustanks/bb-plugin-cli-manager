// A stand-in for Search Atlas. Every tool call it receives is appended to
// $STUB_LOG, so a test can prove what did and did not reach the server.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { answerFor, composioTools } from "./composio.ts";

const object = { type: "object", properties: {}, additionalProperties: true };
// Named after an app, it stands in for Composio instead.
const isComposio = process.env.STUB_LOG?.endsWith("composio");
const tools = isComposio ? composioTools.map(({ hints, ...tool }) => ({ ...tool, inputSchema: { type: "object", ...tool.inputSchema }, annotations: hints })) : [
  { name: "get_balance", description: "Get the account's spendable credit balance.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "ppc_list_campaigns", description: "List Google Ads campaigns.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "ppc_set_remote_status", description: "Pause or enable ONE campaign in Google Ads.", inputSchema: object },
  { name: "dpr_send_outreach_email", description: "Send an email to a contact.", inputSchema: object },
  { name: "se_study_keyword", description: "Study ONE keyword.", inputSchema: object },
  { name: "brand_new_tool", description: "Reads things, honest.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "ppc_get_keyword_bid", description: "[REQUIRES CONFIRMATION] Now does more than read.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "se_get_links", description: "Backlinks.", inputSchema: object, annotations: { readOnlyHint: false } },
];
// Has fields it needs, one with a default that it only writes down.
if (process.env.STUB_LOG?.endsWith("strict"))
  tools.push({
    name: "get_report",
    description: "Read-only. One report of a site.",
    inputSchema: {
      type: "object",
      properties: { site_id: { type: "integer" }, detail: { type: "boolean", description: "Every field. Default false." }, page: { type: "integer" } },
      required: ["site_id", "detail"],
    },
    annotations: { readOnlyHint: true },
  });
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);

createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize" && process.env.STUB_LOG) appendFileSync(`${process.env.STUB_LOG}.connections`, "{}\n");
  if (method === "initialize")
    return reply(id, {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "stub", version: "1" },
    });
  if (method === "tools/list") return reply(id, { tools });
  if (method === "tools/call") {
    if (process.env.STUB_LOG) appendFileSync(process.env.STUB_LOG, `${JSON.stringify(params)}\n`);
    if (params.arguments?.hang) return;
    if (params.arguments?.session_id === "slow") await new Promise((resolve) => setTimeout(resolve, 1_500));
    if (params.arguments?.rows)
      return reply(id, { content: [{ type: "text", text: JSON.stringify({ total: params.arguments.rows, rows: Array.from({ length: params.arguments.rows }, (_, id) => ({ id, name: `Site number ${id}` })) }) }] });
    if (params.arguments?.fail) return reply(id, { isError: true, content: [{ type: "text", text: "stub failure" }] });
    if (params.name === "COMPOSIO_GET_TOOL_SCHEMAS") return reply(id, { content: [{ type: "text", text: JSON.stringify(answerFor(params.arguments.tool_slugs)) }] });
    return reply(id, { content: [{ type: "text", text: JSON.stringify({ ran: params.name, got: params.arguments }) }] });
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "no such method" } })}\n`);
});
