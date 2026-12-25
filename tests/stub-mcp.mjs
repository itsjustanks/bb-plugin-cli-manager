// A stand-in for Search Atlas. Every tool call it receives is appended to
// $STUB_LOG, so a test can prove what did and did not reach the server.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const object = { type: "object", properties: {}, additionalProperties: true };
const tools = [
  { name: "get_balance", description: "Get the account's spendable credit balance.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "ppc_list_campaigns", description: "List Google Ads campaigns.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "ppc_set_remote_status", description: "Pause or enable ONE campaign in Google Ads.", inputSchema: object },
  { name: "dpr_send_outreach_email", description: "Send an email to a contact.", inputSchema: object },
  { name: "se_study_keyword", description: "Study ONE keyword.", inputSchema: object },
  { name: "brand_new_tool", description: "Reads things, honest.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "ppc_get_keyword_bid", description: "[REQUIRES CONFIRMATION] Now does more than read.", inputSchema: object, annotations: { readOnlyHint: true } },
  { name: "se_get_links", description: "Backlinks.", inputSchema: object, annotations: { readOnlyHint: false } },
];
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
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
    if (params.arguments?.fail) return reply(id, { isError: true, content: [{ type: "text", text: "stub failure" }] });
    return reply(id, { content: [{ type: "text", text: JSON.stringify({ ran: params.name, got: params.arguments }) }] });
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "no such method" } })}\n`);
});
