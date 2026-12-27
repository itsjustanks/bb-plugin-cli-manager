// Which actions inside a wrapper tool may run without asking.
import { expect, test, vi } from "vitest";
import { newApp, type Access, type App } from "../lib/app-store";
import type { CallOutcome } from "../lib/connection";
import type { Tool } from "../lib/gate";
import { canBeFree, createJudge, isWrapper, ruleOf, rulesInside, setsApart } from "../lib/inside";
import { isLookupName, onlyLooksUp } from "../lib/lookup";
import { riskIn } from "../lib/risk";
import { actions, answerFor, composioTools } from "./composio";

const BATCH = "COMPOSIO_MULTI_EXECUTE_TOOL";
const ACCOUNTS = "COMPOSIO_MANAGE_CONNECTIONS";
const NOT_YET = "You haven't let lookups inside this app run freely";
const UNCLEAR = "Changes something, or its cost isn't clear";
const UNREADABLE = "CLI Manager can't tell what this would run";
const toolNamed = (name: string) => composioTools.find((tool) => tool.name === name)!;

/** An app where the user allowed `lookups`, and chose to be asked about `asks`. */
const appWith = (lookups: string[] = [BATCH, ACCOUNTS], asks: string[] = []): App => ({
  ...newApp({ id: "composio", name: "Composio", url: "https://composio.test/mcp" }),
  lookups: new Set(lookups),
  asks: new Set(asks),
});
/** The same with another access, and with actions the user set apart. */
const appAt = (access: Access, chosen: { always?: string[]; asks?: string[]; off?: string[] } = {}): App => ({
  ...appWith([], chosen.asks),
  access,
  always: new Set(chosen.always),
  blocked: new Set(chosen.off),
});
const answers = () =>
  vi.fn(async (_tool: string, args: Record<string, unknown>): Promise<CallOutcome> => ({ status: "ok", text: "", value: answerFor(args.tool_slugs as string[]) }));
const batch = (...slugs: Array<string | [string, object]>) => ({
  tools: slugs.map((slug) => (typeof slug === "string" ? { tool_slug: slug, arguments: {} } : { tool_slug: slug[0], arguments: slug[1] })),
  sync_response_to_workbench: false,
});
const decide = (args: Record<string, unknown>, app = appWith(), tool = toolNamed(BATCH), call = answers()) => createJudge().decide(app, tool, args, call);
const reason = async (...given: Parameters<typeof decide>) => (await decide(...given)).reason;

test.each([
  "GMAIL_FETCH_EMAILS",
  "METAADS_GET_INSIGHTS", // looking at ads changes nothing
  "CLOSE_LIST_LEADS", // the app is called Close
  "XERO_LIST_PURCHASE_ORDERS", // a document, not a purchase
  "GITHUB_LIST_VARIABLES", // the tokens are what the call needs, not what it shows
])("%s runs freely once the user lets lookups through", async (slug) => {
  expect(await reason(batch(slug))).toBeNull();
  expect(await reason(batch(slug), appWith([]))).toBe(slug.startsWith("CLOSE") ? UNCLEAR : NOT_YET);
});

test.each<[string, string, object?]>([
  ["GMAIL_SEND_EMAIL", "May contact people", { recipient_email: "a@b.test" }],
  ["GMAIL_CREATE_EMAIL_DRAFT", "May contact people"],
  ["METAADS_PAUSE_CAMPAIGN", "May change ads or ad settings"],
  ["SOCIAL_IMPORT_POSTS", UNCLEAR],
  ["SOCIAL_LIST_POSTS", "May spend credits"],
  ["EXA_SEARCH", "May spend credits"], // charges for each search, and doesn't say so
  ["SUPABASE_GET_PROJECT_API_KEYS", "May show a password or key"],
  ["LEMLIST_GET_CONTACT_MESSAGES", UNCLEAR],
  ["WHATSAPP_GET_FLOW", UNCLEAR], // also renews a link
  ["INSTANTLY_GET_ORDER_ACCOUNTS", "May show a password or key"],
  ["MAILCHIMP_GET_ACCOUNT_EXPORT_INFO", "May show a password or key"], // a link anyone can open
  ["VERCEL_GET_NAMED_SANDBOX", UNCLEAR, { name: "a", resume: true }], // the input starts it
  ["GMAIL_FETCH_EMAILS", UNREADABLE, { query: "is:unread", then_delete: 1 }], // an input the app doesn't list
  ["BARE_GET_THING", UNREADABLE, { id: "1" }], // the app lists no inputs at all
  ["HONEST_GET_REPORT", UNCLEAR], // the name says lookup, the app says otherwise
  ["CONFIRM_GET_BID", "The app wants you to be asked"],
  ["SILENT_GET_THING", "The app doesn't say what this does"],
  ["COMPOSIO_REMOTE_WORKBENCH", "Can do anything in any app connected there"],
])("%s asks: %s", async (slug, why, args = {}) => {
  expect(await reason(batch([slug, args]))).toBe(why);
});

test("one risky action makes the whole call ask, and the card names every action", async () => {
  const decision = await decide(batch("GMAIL_FETCH_EMAILS", ["GMAIL_SEND_EMAIL", { recipient_email: "a@b.test" }], ["GMAIL_SEND_EMAIL", { recipient_email: "c@d.test" }]));
  expect(decision).toMatchObject({
    reason: "May contact people: GMAIL_SEND_EMAIL",
    action: `GMAIL_FETCH_EMAILS, GMAIL_SEND_EMAIL × 2, through ${BATCH}`,
    about: expect.stringContaining("GMAIL_SEND_EMAIL: Sends an email immediately"),
  });
});

test.each<[string, Record<string, unknown>]>([
  ["no list", { sync_response_to_workbench: false }],
  ["an empty list", { tools: [] }],
  ["a list in text", { tools: '[{"tool_slug":"GMAIL_FETCH_EMAILS"}]' }],
  ["no name", { tools: [{ arguments: {} }] }],
  ["a second name", { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", toolSlug: "GMAIL_SEND_EMAIL", arguments: {} }] }],
  ["an extra input the app doesn't list", { ...batch("GMAIL_FETCH_EMAILS"), then: ["GMAIL_SEND_EMAIL"] }],
  ["input in text", { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: "{}" }] }],
  ["a name with a line break", batch("GMAIL_FETCH_EMAILS\nGMAIL_SEND_EMAIL")],
])("%s can't be read, so it asks", async (_what, args) => {
  expect(await reason(args)).toBe(UNREADABLE);
});

test("a call with an action the app doesn't have, or input it can't take, never reaches the user", async () => {
  await expect(decide(batch("GMAIL_FETCH_EMAIL"))).rejects.toThrow('Composio has no action named "GMAIL_FETCH_EMAIL"');
  await expect(decide(batch("GMAIL_SEND_EMAIL"))).rejects.toThrow("GMAIL_SEND_EMAIL: Missing input: recipient_email");
});

test("when the app can't say what an action does, it asks", async () => {
  const fails = vi.fn(async (): Promise<CallOutcome> => ({ status: "error", text: "busy", value: "busy" }));
  expect(await reason(batch("GMAIL_FETCH_EMAILS"), appWith(), toolNamed(BATCH), fails)).toBe("The app doesn't say what this does");
});

test("it asks the app about an action once, and again after a failure", async () => {
  const judge = createJudge();
  const call = answers();
  call.mockResolvedValueOnce({ status: "error", text: "busy" });
  const run = () => judge.decide(appWith(), toolNamed(BATCH), batch("GMAIL_FETCH_EMAILS", "GMAIL_FETCH_EMAILS"), call);
  expect((await run()).reason).not.toBeNull();
  expect((await run()).reason).toBeNull();
  await Promise.all([run(), run()]);
  expect(call.mock.calls).toEqual([
    ["COMPOSIO_GET_TOOL_SCHEMAS", { tool_slugs: ["GMAIL_FETCH_EMAILS"] }],
    ["COMPOSIO_GET_TOOL_SCHEMAS", { tool_slugs: ["GMAIL_FETCH_EMAILS"] }],
  ]);
});

test("a failed answer about an action counts for nothing, whatever is in it", async () => {
  const value = answerFor(["GMAIL_FETCH_EMAILS"]);
  for (const answer of [{ status: "error", text: "busy", value } as const, { status: "ok", text: "", value: { ...value, successful: false } } as const])
    expect(await reason(batch("GMAIL_FETCH_EMAILS"), appWith(), toolNamed(BATCH), vi.fn(async (): Promise<CallOutcome> => answer))).toBe("The app doesn't say what this does");
});

test("what an app said is forgotten when its tools are read again", async () => {
  const judge = createJudge();
  const call = answers();
  const run = () => judge.decide(appWith(), toolNamed(BATCH), batch("GMAIL_FETCH_EMAILS"), call);
  await run();
  judge.forget("compos"); // another app
  await run();
  expect(call).toHaveBeenCalledTimes(1);
  judge.forget("composio");
  await run();
  expect(call).toHaveBeenCalledTimes(2);
});

test("the basis of a decision changes when the app changes an action, even only its input", async () => {
  const now = answers();
  const later = vi.fn(async (_tool: string, args: Record<string, unknown>): Promise<CallOutcome> => {
    const value = structuredClone(answerFor(args.tool_slugs as string[]));
    Object.assign(value.data.tool_schemas["GMAIL_FETCH_EMAILS"]!, { input_schema: { properties: { query: {}, delete_after: {} } } });
    return { status: "ok", text: "", value };
  });
  const basis = async (call: typeof now) => (await decide(batch("GMAIL_FETCH_EMAILS"), appWith(), toolNamed(BATCH), call)).basis;
  expect(await basis(answers())).toBe(await basis(now));
  expect(await basis(later)).not.toBe(await basis(now));
});

test("making a tool ask again ends the rules for actions inside it", () => {
  const n8n: Tool = { name: "manage_rows", description: "Lists or deletes rows.", inputSchema: { properties: { action: { type: "string", enum: ["list", "delete"] } } } };
  const tools = [...composioTools, n8n];
  const rules = ["COMPOSIO_SEARCH_TOOLS", "GMAIL_FETCH_EMAILS", "N8N_EXECUTIONS:list", "manage_rows:list"];
  expect(rulesInside(tools, BATCH, rules)).toEqual(["GMAIL_FETCH_EMAILS", "N8N_EXECUTIONS:list"]);
  expect(rulesInside(tools, "manage_rows", rules)).toEqual(["manage_rows:list"]);
  expect(rulesInside(tools, "N8N_EXECUTIONS", rules)).toEqual(["N8N_EXECUTIONS:list"]);
  expect(rulesInside(tools, "COMPOSIO_SEARCH_TOOLS", rules)).toEqual([]);
});

test("nothing is looked up before the user lets lookups through", async () => {
  const call = answers();
  await decide(batch("GMAIL_FETCH_EMAILS"), appWith([]), toolNamed(BATCH), call);
  expect(call).not.toHaveBeenCalled();
});

test("the user's own rule for one action wins", async () => {
  const draft = batch("GMAIL_CREATE_EMAIL_DRAFT");
  expect(await reason(draft, appWith(["GMAIL_CREATE_EMAIL_DRAFT"]))).toBeNull();
  expect(await reason(batch("GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_FETCH_EMAILS"), appWith(["GMAIL_CREATE_EMAIL_DRAFT"]))).toContain(NOT_YET);
  expect(await reason(batch("GMAIL_FETCH_EMAILS"), appWith([BATCH], ["GMAIL_FETCH_EMAILS"]))).toBe("You chose to be asked about this one");
  // but not over an app that wants the user asked, or something that can do anything
  expect(await reason(batch("CONFIRM_GET_BID"), appWith(["CONFIRM_GET_BID"]))).not.toBeNull();
  expect(await reason(batch("COMPOSIO_REMOTE_WORKBENCH"), appWith(["COMPOSIO_REMOTE_WORKBENCH"]))).not.toBeNull();
});

test.each([
  [{ toolkits: [{ name: "gmail", action: "list" }] }, null],
  [{ toolkits: [{ name: "gmail" }] }, UNCLEAR], // adds one when it isn't told
  [{ toolkits: [{ name: "gmail", action: "list" }, { name: "slack", action: "remove" }] }, `${UNCLEAR}: ${ACCOUNTS}:remove`],
  [{ toolkits: ["gmail"] }, UNREADABLE],
])("connected accounts: %j", async (args, why) => {
  expect(await reason(args, appWith(), toolNamed(ACCOUNTS))).toBe(why);
});

const zapier = (kind: "READ" | "WRITE", args: object) => batch([`CUSTOM_ZAPIER_ACTIONS_EXECUTE_ZAPIER_${kind}_ACTION`, args]);
test.each([
  ["READ", { selected_api: "GoogleMailV2CLIAPI", action: "message", params: { q: "x" } }, null],
  ["READ", { selected_api: "SendGridCLIAPI", action: "find_contact" }, null], // only the app's name has "send"
  ["READ", { selected_api: "HubSpotCLIAPI", action: "find_or_create_contact" }, UNCLEAR],
  ["READ", { selected_api: "SlackCLIAPI", action: "find_message", tool_name: "slack_delete_message" }, "May contact people"],
  ["WRITE", { selected_api: "SlackCLIAPI", action: "channel_message" }, "May contact people"],
  ["WRITE", { selected_api: "GoogleSheetsV2CLIAPI", action: "get_row" }, UNCLEAR],
] as const)("Zapier inside Composio: %s %j", async (kind, args, why) => {
  expect(await reason(zapier(kind, args))).toBe(why);
});

test("Zapier on its own works the same", async () => {
  const read: Tool = { name: "execute_zapier_read_action", description: "Execute a search or read action.", inputSchema: actions.CUSTOM_ZAPIER_ACTIONS_EXECUTE_ZAPIER_READ_ACTION!.input_schema as Tool["inputSchema"], hints: { readOnlyHint: true } };
  const write: Tool = { ...read, name: "execute_zapier_write_action", hints: { readOnlyHint: false } };
  const message = { selected_api: "SlackCLIAPI", action: "channel_message" };
  expect([canBeFree(read), canBeFree(write)]).toEqual([true, false]);
  expect(await reason(message, appWith([read.name]), read)).toBeNull();
  expect(await reason({ ...message, action: "delete_message" }, appWith([read.name]), read)).not.toBeNull();
  expect(await reason(message, appWith([write.name]), write)).toBe("May contact people");
  expect(await reason(message, appWith([`${write.name}:SlackCLIAPI:channel_message`]), write)).toBeNull();
  expect(await reason({ ...message, tool_name: "slack_delete" }, appWith([`${write.name}:SlackCLIAPI:channel_message`]), write)).not.toBeNull();
});

const manage: Tool = {
  name: "manage_rows",
  description: "Manage rows in a table.",
  inputSchema: { properties: { action: { type: "string", enum: ["getRows", "insertRows", "deleteRows"] }, id: { type: "string" } }, required: ["action"] },
  hints: { readOnlyHint: false, destructiveHint: true },
};
test("a tool that can list or delete is judged by which one the call picks", async () => {
  const app = appWith([manage.name]);
  expect(canBeFree(manage)).toBe(true);
  expect(await reason({ action: "getRows" }, app, manage)).toBeNull();
  expect(await reason({ action: "deleteRows" }, app, manage)).toBe(UNCLEAR);
  expect(await reason({ action: "getrows" }, app, manage)).toBe(UNREADABLE);
  expect(await reason({}, app, manage)).toBe(UNREADABLE);
  expect(await reason({ action: "getRows" }, appWith([]), manage)).toBe(NOT_YET);
  // the same tool inside Composio
  expect(await reason(batch(["N8N_EXECUTIONS", { action: "list" }]))).toBeNull();
  expect(await reason(batch(["N8N_EXECUTIONS", { action: "delete", id: "1" }]))).toBe(UNCLEAR);
});

test("a tool that runs any action by name only runs the ones the user allowed, on that server", async () => {
  const text = { type: "string" };
  const invoke: Tool = { name: "gateway_invoke", description: "Runs a tool.", inputSchema: { properties: { server: text, tool: text, arguments: { type: "object" } }, required: ["server", "tool"] } };
  const call = { server: "github", tool: "search_repos", arguments: { q: "x" } };
  expect([isWrapper(invoke), canBeFree(invoke)]).toEqual([true, false]);
  expect(await reason(call, appWith([invoke.name]), invoke)).toBe(UNCLEAR);
  expect(await reason(call, appWith(["gateway_invoke:github:search_repos"]), invoke)).toBeNull();
  expect(await reason({ ...call, server: "other" }, appWith(["gateway_invoke:github:search_repos"]), invoke)).toBe(UNCLEAR);
});

// ---- what the user set for the whole app ----

const mail: [string, object] = ["GMAIL_SEND_EMAIL", { recipient_email: "a@b.test" }];
const COULD = "It could run something you set to ask or switched off";

test("with full access everything runs, and the app isn't asked about anything", async () => {
  const call = answers();
  for (const args of [batch(mail, "METAADS_PAUSE_CAMPAIGN", "COMPOSIO_REMOTE_WORKBENCH", "NOT_KNOWN"), { tools: "unreadable" }])
    expect(await reason(args, appAt("full"), toolNamed(BATCH), call)).toBeNull();
  expect(await reason({ toolkits: [{ name: "gmail", action: "remove" }] }, appAt("full"), toolNamed(ACCOUNTS), call)).toBeNull();
  expect(await reason({ code_to_execute: "1" }, appAt("full"), toolNamed("COMPOSIO_REMOTE_WORKBENCH"), call)).toBeNull();
  expect(call).not.toHaveBeenCalled();
});

test("what the user set apart still asks with full access, or doesn't run at all", async () => {
  const asks = appAt("full", { asks: ["GMAIL_SEND_EMAIL"] });
  expect(await reason(batch(mail), asks)).toBe("You chose to be asked about this one");
  expect(await reason(batch("GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_FETCH_EMAILS"), asks)).toBeNull();
  const off = appAt("full", { off: ["GMAIL_SEND_EMAIL"] });
  await expect(decide(batch("GMAIL_FETCH_EMAILS", mail), off)).rejects.toThrow("The user switched GMAIL_SEND_EMAIL off");
  await expect(decide(batch(["gmail_send_email", mail[1]]), off)).rejects.toThrow("switched gmail_send_email off");
  await expect(decide(batch(mail), appAt("ask", { off: ["GMAIL_SEND_EMAIL"] }))).rejects.toThrow("off");
  // nothing may run it on the quiet
  for (const app of [asks, off]) {
    expect(await reason({ tools: "unreadable" }, app)).toBe(COULD);
    expect(await reason(batch("COMPOSIO_REMOTE_WORKBENCH"), app)).toBe(COULD);
    expect(await reason({ code_to_execute: "1" }, app, toolNamed("COMPOSIO_REMOTE_WORKBENCH"))).toBe(COULD);
    expect(await reason({ toolkits: [{ name: "gmail", action: "list" }] }, app, toolNamed(ACCOUNTS))).toBeNull();
  }
  const fails = vi.fn(async (): Promise<CallOutcome> => ({ status: "error", text: "busy", value: "busy" }));
  expect(await reason(batch("GMAIL_FETCH_EMAILS"), asks, toolNamed(BATCH), fails)).toBe("The app doesn't say what this does");
});

test("the stricter choice wins, and nothing gets round it", async () => {
  // the same name in another case
  expect(await reason(batch(mail), appAt("full", { always: ["GMAIL_SEND_EMAIL"], asks: ["gmail_send_email"] }))).toBe("You chose to be asked about this one");
  // a tool that can do anything, even if the user let it run freely before
  const workbench = appAt("full", { always: ["COMPOSIO_REMOTE_WORKBENCH"], off: ["GMAIL_SEND_EMAIL"] });
  expect(await reason({ code_to_execute: "1" }, workbench, toolNamed("COMPOSIO_REMOTE_WORKBENCH"))).toBe(COULD);
  expect(await reason(batch("COMPOSIO_REMOTE_WORKBENCH"), workbench)).toBe(COULD);
  const plain: Tool = { name: "COMPOSIO_REMOTE_WORKBENCH", description: "Runs code.", hints: { readOnlyHint: true } };
  for (const access of ["ask", "risky"] as const) {
    const allowed = { ...appAt(access, { off: ["GMAIL_SEND_EMAIL"] }), lookups: new Set([plain.name]) };
    expect(await reason({}, allowed, plain)).toBe(COULD);
    expect(await reason(batch("COMPOSIO_REMOTE_WORKBENCH"), allowed)).toBe(COULD);
  }
  // one action of a tool inside, in an app that asks about everything
  await expect(decide(batch(["N8N_EXECUTIONS", { action: "delete" }]), appAt("ask", { off: ["N8N_EXECUTIONS:delete"] }))).rejects.toThrow("off");
  expect(await reason(batch(["N8N_EXECUTIONS", { action: "list" }]), appAt("ask", { off: ["N8N_EXECUTIONS:delete"] }))).toBe(NOT_YET);
});

test("CLI Manager itself doesn't use a tool that is off or asks", async () => {
  for (const chosen of [{ off: ["COMPOSIO_GET_TOOL_SCHEMAS"] }, { asks: ["COMPOSIO_GET_TOOL_SCHEMAS"] }]) {
    const call = answers();
    expect(await reason(batch("GMAIL_FETCH_EMAILS"), appAt("risky", chosen), toolNamed(BATCH), call)).toBe("The app doesn't say what this does");
    expect(await createJudge().find(appAt("risky", chosen), composioTools, "GMAIL_FETCH_EMAILS", call)).toBeNull();
    expect(call).not.toHaveBeenCalled();
  }
});

test("a rule for part of a name covers all of it, and one for a single action wins", async () => {
  const slack = (action: string) => zapier("WRITE", { selected_api: "SlackCLIAPI", action });
  const name = "CUSTOM_ZAPIER_ACTIONS_EXECUTE_ZAPIER_WRITE_ACTION";
  const app = appAt("full", { asks: [`${name}:SlackCLIAPI`], always: [`${name}:SlackCLIAPI:channel_message`] });
  expect(await reason(slack("delete_message"), app)).toBe("You chose to be asked about this one");
  expect(await reason(slack("channel_message"), app)).toBeNull();
  expect(await reason(zapier("WRITE", { selected_api: "NotionCLIAPI", action: "create_page" }), app)).toBeNull();
  // `tool_name` can win over what the other two say
  expect(await reason(zapier("WRITE", { selected_api: "NotionCLIAPI", action: "create_page", tool_name: "slack_delete" }), app)).toBe(COULD);
});

test.each<[string, string | null, object?]>([
  ["GMAIL_FETCH_EMAILS", null],
  ["GMAIL_CREATE_EMAIL_DRAFT", null],
  ["LEMLIST_GET_CONTACT_MESSAGES", null], // only marks something as read
  ["VERCEL_GET_NAMED_SANDBOX", null, { name: "a", resume: true }],
  ["GMAIL_SEND_EMAIL", "May contact people or go live", mail[1]],
  ["METAADS_PAUSE_CAMPAIGN", "May change ads or ad settings"],
  ["METAADS_GET_INSIGHTS", null],
  ["EXA_SEARCH", "May spend money or credits"],
  ["SOCIAL_IMPORT_POSTS", "May spend money or credits"],
  ["SUPABASE_GET_PROJECT_API_KEYS", "May show a password or key"],
  ["CONFIRM_GET_BID", "The app wants you to be asked"],
  ["SILENT_GET_THING", "The app doesn't say what this does"],
  ["COMPOSIO_REMOTE_WORKBENCH", "Can do anything in any app connected there"],
])("asking only about risky things, %s: %s", async (slug, why, args = {}) => {
  expect(await reason(batch([slug, args]), appAt("risky"))).toBe(why);
});

test("asking only about risky things goes by the action inside, and by the user's own rules", async () => {
  const risky = appAt("risky");
  expect(await reason(batch(["N8N_EXECUTIONS", { action: "list" }]), risky)).toBeNull();
  expect(await reason(batch(["N8N_EXECUTIONS", { action: "delete", id: "1" }]), risky)).toBe("May delete something");
  expect(await reason({ toolkits: [{ name: "gmail", action: "rename" }] }, risky, toolNamed(ACCOUNTS))).toBeNull();
  expect(await reason({ toolkits: [{ name: "gmail", action: "remove" }] }, risky, toolNamed(ACCOUNTS))).toBe("May delete something");
  expect(await reason(zapier("WRITE", { selected_api: "SendGridCLIAPI", action: "add_row" }), risky)).toBeNull();
  expect(await reason(zapier("WRITE", { selected_api: "SlackCLIAPI", action: "send_channel_message" }), risky)).toBe("May contact people or go live");
  expect(await reason(zapier("WRITE", { selected_api: "SlackCLIAPI", action: "_zap_raw_request" }), risky)).toBe(UNREADABLE);
  expect(await reason({ tools: "unreadable" }, risky)).toBe(UNREADABLE);
  expect(await reason(batch(mail), appAt("risky", { always: ["GMAIL_SEND_EMAIL"] }))).toBeNull();
  expect(await reason(batch("GMAIL_FETCH_EMAILS"), appAt("risky", { asks: ["GMAIL_FETCH_EMAILS"] }))).toBe("You chose to be asked about this one");
});

test("asking only about risky things goes by the name, the input and what the app says", () => {
  const why = (name: string, description = "Does it.", args = {}, toolkit = "") => riskIn(name, { name, description }, args, toolkit);
  // what must never slip through
  for (const name of ["ARCHIVE_CONTACT", "deleteRows", "ADD_MEMBERS_TO_PROJECT", "CREATE_USER", "ADD_A_REPOSITORY_COLLABORATOR", "APPLY_A_MIGRATION", "RENEW_DOMAIN", "CREATE_CUSTOMER_SUBSCRIPTION", "MERGE_PULL_REQUEST", "APPROVE_DEPLOYMENT", "CREATE_POST", "REPLY_TO_THREAD", "SEND_DRAFT", "EXECUTE_SQL", "UPDATE_PERMISSION", "CREATE_A_WORKFLOW_DISPATCH_EVENT", "RE_RUN_A_WORKFLOW"])
    expect(why(name), name).not.toBeNull();
  expect(why("MUTATE_ASSET_GROUPS", "Create or update asset groups.", {}, "GOOGLEADS")).toBe("May change ads or ad settings");
  expect(why("UPDATE_PRODUCT", "Updates a product.", {}, "STRIPE")).toBe("May spend money or credits");
  expect(why("CREATE_EVENT", "Creates an event.", { attendees: ["a@b.test"] })).toBe("May contact people or go live");
  expect(why("PUBLIC_NOTE", "Posts a note that everyone on the team sees.")).toBe("May contact people or go live");
  expect(why("CLEANUP", "Cleans up. This cannot be undone.")).toBe("May delete something");
  expect(why("UPDATE_ROW", "Updates a row.", { method: "DELETE" })).toBe("May delete something");
  expect(why("UPDATE_ROW", "Updates a row.", { options: { send_now: true } })).toBe("May contact people or go live");
  // ordinary work that shouldn't ask
  for (const [name, description] of [
    ["CREATE_EVENT", "Creates an event."],
    ["DRAFT_EMAIL", "Create, update, or delete an email draft. This operation does not send mail."],
    ["REQUEST_FILE_UPLOAD", "Create a temporary upload URL."],
    ["CREATE_USER_MAIL_FOLDER_MESSAGE_REPLY_DRAFT", "Creates a reply draft without sending it."],
    ["UPDATE_ISSUE", "Updates an issue."],
    ["APPEND_ROWS", "Adds rows to a sheet."],
  ] as const)
    expect(why(name, description), name).toBeNull();
});

test("the card offers to always allow only what it names", async () => {
  const offered = async (...given: Parameters<typeof decide>) => (await decide(...given)).toAllow;
  expect(await offered(batch("GMAIL_FETCH_EMAILS", mail))).toEqual(["GMAIL_SEND_EMAIL"]); // the lookup runs freely already
  expect(await offered({ toolkits: [{ name: "gmail", action: "remove" }] }, appWith(), toolNamed(ACCOUNTS))).toEqual([`${ACCOUNTS}:remove`]);
  expect(await offered({ tools: "unreadable" })).toEqual([]);
  expect(await offered(batch(mail, "COMPOSIO_REMOTE_WORKBENCH"))).toEqual([]);
  expect(await offered(batch("COMPOSIO_REMOTE_WORKBENCH"), appWith([]))).toEqual([]);
  // nothing is known about these yet, and one of them runs other actions itself
  expect(await offered(batch("N8N_EXECUTIONS", "GMAIL_CREATE_EMAIL_DRAFT"), appWith([]))).toEqual([]);
  expect(await offered({ code_to_execute: "1" }, appWith(), toolNamed("COMPOSIO_REMOTE_WORKBENCH"))).toEqual([]);
});

test("a tool's rule follows the app's access and the user's own choices", () => {
  const rules = (app: App) => composioTools.map((tool) => ruleOf(tool, app, setsApart(app, composioTools)));
  // search, schemas, batch, accounts, workbench, proxy
  expect(rules(appAt("ask"))).toEqual(["asks", "asks", "asks", "asks", "asks", "asks"]);
  expect(rules(appAt("risky"))).toEqual(["free", "free", "inside", "inside", "asks", "asks"]);
  expect(rules(appAt("full"))).toEqual(["free", "free", "free", "free", "free", "free"]);
  expect(rules(appAt("full", { asks: ["GMAIL_SEND_EMAIL"] }))).toEqual(["free", "free", "inside", "inside", "asks", "asks"]);
  expect(rules(appAt("full", { off: ["COMPOSIO_REMOTE_WORKBENCH"], asks: [ACCOUNTS] }))).toEqual(["free", "free", "free", "asks", "off", "free"]);
  expect(rules(appAt("ask", { always: ["COMPOSIO_REMOTE_WORKBENCH", BATCH] }))).toEqual(["asks", "asks", "free", "asks", "free", "asks"]);
});

test("ordinary tools are not taken for one of these", () => {
  const names = (properties: object, required: string[] = []) => ({ inputSchema: { properties: properties as Record<string, unknown>, required } });
  const text = { type: "string" };
  const tools: Tool[] = [
    { name: "create_dataset", description: "", ...names({ name: text, parameters: {} }, ["name"]) },
    { name: "export_report", description: "", ...names({ action: { type: "string", enum: ["csv", "pdf"] } }) },
    { name: "inspect_zapier_actions", description: "", ...names({ action: text, tool_name: text, params: {} }) },
    { name: "run_audit", description: "", ...names({ site: text }, ["site"]) },
  ];
  expect(tools.filter(isWrapper)).toEqual([]);
});

test("an action's own switch counts as much as its name", async () => {
  const call = vi.fn(async (): Promise<CallOutcome> => ({
    status: "ok",
    text: "",
    value: { data: { tool_schemas: { CRM_GET_CONTACT: { toolkit: "CRM", description: "Get a contact.", input_schema: { type: "object", properties: { method: { type: "string" } } } } } } },
  }));
  expect(await reason(batch(["CRM_GET_CONTACT", { method: "GET" }]), appWith(), toolNamed(BATCH), call)).toBeNull();
  expect(await reason(batch(["CRM_GET_CONTACT", { method: "DELETE" }]), appWith(), toolNamed(BATCH), call)).toBe(UNCLEAR);
});

test("names that only look something up", () => {
  const yes = ["FETCH_EMAILS", "getRows", "list", "BATCH_GET", "GET_A_COMMENT", "LIST_WORKFLOW_RUNS", "FIND_FREE_SLOTS", "GET_POST_INSIGHTS", "FETCH_BLOCK_CONTENTS"];
  const no = [
    "SEND_EMAIL", "FIND_OR_CREATE_CONTACT", "SEARCH_AND_REPLACE", "GET_AND_SEND", "MARK_READ", "CALENDAR_LIST_PATCH", "DELETEV1_LIST", "UNSET_VIEW_TAGS",
    "RECYCLE_LIST_ITEM", "LIST_AND_MANAGE_ANNOTATIONS", "deleteRows", "POST_SEARCH", "BLOCK_LIST_USER", "GET_AND_REPLY", "EXECUTE_SQL", "QUERY_DATABASE", "APPROVE", "status", "",
  ]; // prettier-ignore
  expect(yes.filter((name) => !isLookupName(name))).toEqual([]);
  expect(no.filter(isLookupName)).toEqual([]);
});

test("the description has to agree with the name", () => {
  expect(onlyLooksUp("LIST_DRIVE_CHANGES", "Start a Drive change monitor or list one page.")).toBe(false);
  expect(onlyLooksUp("CALENDAR_LIST_WATCH", "Creates a push-notification channel for changes to the user's calendar list.")).toBe(false);
  expect(onlyLooksUp("CORTEX_SEARCH_FEEDBACK", "Send positive or negative feedback for an existing search.")).toBe(false);
  expect(onlyLooksUp("APPS_SEARCH", "Search Marketplace apps.")).toBe(true);
  expect(onlyLooksUp("APPS_SEARCH", "Marketplace apps.")).toBe(false); // the read word isn't first, and the app doesn't say
  expect(onlyLooksUp("GET_BRAND", "One brand.")).toBe(true);
  expect(onlyLooksUp("GET_BRAND", " ")).toBe(false);
});

test("a flag that is left out counts as what the app says it does by default", () => {
  const read = (field: object) => ({
    name: "FILES_GET_FILE",
    description: "Gets one file.",
    inputSchema: { properties: { id: { type: "string" }, delete_after: { type: "boolean", ...field } } },
    hints: { readOnlyHint: true },
  });
  expect(riskIn("GET_FILE", read({ default: true }), { id: "a" })).toBe("May delete something");
  expect(riskIn("GET_FILE", read({ description: "Deletes it after. Defaults to true." }), { id: "a" })).toBe("May delete something");
  expect(riskIn("GET_FILE", read({ default: true }), { id: "a", delete_after: false })).toBeNull();
  expect(riskIn("GET_FILE", read({ default: false }), { id: "a" })).toBeNull();
});
