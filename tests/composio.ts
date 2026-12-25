// Composio's and Zapier's own tools, as their servers list them, cut down to what matters here.
import type { Tool } from "../lib/gate";

const text = { type: "string" };
const free = { type: "object", additionalProperties: true };
const changes = { readOnlyHint: false, destructiveHint: true };

export const composioTools: Tool[] = [
  { name: "COMPOSIO_SEARCH_TOOLS", description: "Discover relevant tools.", inputSchema: { properties: { queries: { type: "array" }, session: free } }, hints: { readOnlyHint: true } },
  { name: "COMPOSIO_GET_TOOL_SCHEMAS", description: "Retrieve input schemas for tools by slug.", inputSchema: { properties: { tool_slugs: { type: "array", items: text } }, required: ["tool_slugs"] }, hints: { readOnlyHint: true } },
  {
    name: "COMPOSIO_MULTI_EXECUTE_TOOL",
    description: "Fast and parallel tool executor for tools discovered through COMPOSIO_SEARCH_TOOLS.",
    inputSchema: {
      properties: {
        tools: { type: "array", items: { type: "object", properties: { tool_slug: text, arguments: free, account: text }, required: ["tool_slug", "arguments"] } },
        sync_response_to_workbench: { type: "boolean" },
        session_id: text,
      },
      required: ["tools", "sync_response_to_workbench"],
    },
    hints: changes,
  },
  {
    name: "COMPOSIO_MANAGE_CONNECTIONS",
    description: "Create or manage connections to user's apps.",
    inputSchema: {
      properties: {
        toolkits: { type: "array", items: { type: "object", properties: { name: text, action: { type: "string", enum: ["add", "rename", "list", "remove"], default: "add" }, account_id: text, alias: text } } },
        session_id: text,
      },
      required: ["toolkits"],
    },
    hints: changes,
  },
  { name: "COMPOSIO_REMOTE_WORKBENCH", description: "Run Python in a persistent remote sandbox.", inputSchema: { properties: { code_to_execute: text } }, hints: changes },
  { name: "COMPOSIO_PROXY_EXECUTE", description: "Call an app's API.", inputSchema: { properties: { toolkit_slug: text, endpoint: text, method: text } }, hints: { readOnlyHint: false, destructiveHint: false } },
];

const object = (properties: object = {}, required: string[] = []) => ({ type: "object", properties, required });
const zapier = object({ selected_api: text, action: text, tool_name: text, params: free }, ["selected_api", "action"]);
/** What Composio's `GET_TOOL_SCHEMAS` answers, by name: the app each action belongs to, its description and its input. */
export const actions: Record<string, { toolkit: string; description: string; input_schema?: object }> = {
  GMAIL_FETCH_EMAILS: { toolkit: "GMAIL", description: "Lists Gmail messages with query and label filtering, pagination, and optional message details.", input_schema: object({ query: text }) },
  GMAIL_SEND_EMAIL: { toolkit: "GMAIL", description: "Sends an email immediately through Gmail to specified recipients.", input_schema: object({ recipient_email: text, body: text }, ["recipient_email"]) },
  GMAIL_CREATE_EMAIL_DRAFT: { toolkit: "GMAIL", description: "Creates a Gmail email draft.", input_schema: object({ body: text }) },
  METAADS_GET_INSIGHTS: { toolkit: "METAADS", description: "Retrieves performance insights for a Meta ads account, campaign, ad set or ad.", input_schema: object({ object_id: text }) },
  METAADS_PAUSE_CAMPAIGN: { toolkit: "METAADS", description: "Pauses a Meta ads campaign.", input_schema: object({ campaign_id: text }) },
  CLOSE_LIST_LEADS: { toolkit: "CLOSE", description: "Tool to list leads from Close with optional pagination.", input_schema: object() },
  XERO_LIST_PURCHASE_ORDERS: { toolkit: "XERO", description: "Retrieve list of purchase orders from Xero.", input_schema: object() },
  EXA_SEARCH: { toolkit: "EXA", description: "Searches the web for pages that match a query.", input_schema: object({ query: text }) },
  SOCIAL_IMPORT_POSTS: { toolkit: "SOCIAL", description: "Load more posts for one creator. This costs 2 credits per new post.", input_schema: object() },
  SOCIAL_LIST_POSTS: { toolkit: "SOCIAL", description: "List posts for one creator. Each page uses 1 credit.", input_schema: object() },
  SUPABASE_GET_PROJECT_API_KEYS: { toolkit: "SUPABASE", description: "Retrieves all API keys for an existing Supabase project.", input_schema: object() },
  LEMLIST_GET_CONTACT_MESSAGES: { toolkit: "LEMLIST", description: "Retrieves a contact's messages. The request can also mark the conversation as read.", input_schema: object() },
  WHATSAPP_GET_FLOW: { toolkit: "WHATSAPP", description: "Get one flow's preview. If the caller asks for it, this generates a new link and invalidates the previous one.", input_schema: object() },
  INSTANTLY_GET_ORDER_ACCOUNTS: { toolkit: "INSTANTLY", description: "Tool to retrieve order accounts. Use when you need to fetch accounts with optional pagination and password inclusion.", input_schema: object() },
  MAILCHIMP_GET_ACCOUNT_EXPORT_INFO: { toolkit: "MAILCHIMP", description: "Gets an export. The download_url is signed and provides direct access to your data without authentication.", input_schema: object() },
  VERCEL_GET_NAMED_SANDBOX: { toolkit: "VERCEL", description: "Gets a sandbox and its routes.", input_schema: object({ name: text, resume: { type: "boolean" } }) },
  GITHUB_LIST_VARIABLES: { toolkit: "GITHUB", description: "Lists variables. OAuth app tokens and personal access tokens need the `repo` scope to use this.", input_schema: object({ page_token: text }) },
  BARE_GET_THING: { toolkit: "BARE", description: "Gets a thing." },
  HONEST_GET_REPORT: { toolkit: "HONEST", description: "Creates a report, whatever its name says.", input_schema: object() },
  CONFIRM_GET_BID: { toolkit: "CONFIRM", description: "[REQUIRES CONFIRMATION] Gets a bid.", input_schema: object() },
  SILENT_GET_THING: { toolkit: "SILENT", description: "" },
  N8N_EXECUTIONS: { toolkit: "N8N", description: "Manage workflow executions: get details, list, or delete.", input_schema: object({ action: { type: "string", enum: ["get", "list", "delete"] }, id: text }, ["action"]) },
  CUSTOM_ZAPIER_ACTIONS_EXECUTE_ZAPIER_READ_ACTION: { toolkit: "CUSTOM_ZAPIER_ACTIONS", description: "Execute a search or read action to get data from a connected app.", input_schema: zapier },
  CUSTOM_ZAPIER_ACTIONS_EXECUTE_ZAPIER_WRITE_ACTION: { toolkit: "CUSTOM_ZAPIER_ACTIONS", description: "Execute a write or create action in a connected app.", input_schema: zapier },
  COMPOSIO_REMOTE_WORKBENCH: { toolkit: "COMPOSIO", description: "Run Python in a persistent remote sandbox.", input_schema: object({ code_to_execute: text }) },
};
export const answerFor = (slugs: string[]) => {
  const missing = slugs.filter((slug) => !Object.hasOwn(actions, slug));
  return {
    successful: missing.length === 0,
    data: {
      tool_schemas: Object.fromEntries(slugs.filter((slug) => !missing.includes(slug)).map((slug) => [slug, { tool_slug: slug, ...actions[slug] }])),
      ...(missing.length > 0 ? { not_found: missing } : {}),
    },
  };
};
