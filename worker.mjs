// Talks to one app through mcporter, in its own process, for one job.
//
// This uses mcporter's library, not its `call` command. The command re-sends a
// call under the closest matching name when the server says a tool is missing,
// so an approved call could turn into a different one. `callTool` sends the
// exact name, once.
//
// Reads one JSON job on stdin. Writes JSON lines on stdout.
import { createRuntime } from "mcporter";

const SERVER = "app"; // the only server in this app's config
const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
console.log = console.info = console.debug = console.error; // keep stdout for JSON

let input = "";
for await (const chunk of process.stdin) input += chunk;
const job = JSON.parse(input);

const quiet = { debug() {}, info() {}, warn: console.error, error: (message) => console.error(message) };
const runtime = await createRuntime({ configPath: job.configPath, logger: quiet, oauthTimeoutMs: job.timeoutMs });

async function listTools() {
  // Straight from the client: mcporter's own list drops the read-only hints.
  const { client } = await runtime.connect(SERVER, { disableOAuth: true });
  const tools = [];
  let cursor;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 60_000 });
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools.map(({ name, description = "", inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    ...(annotations ? { hints: annotations } : {}),
  }));
}

const jobs = {
  list: async () => ({ tools: await listTools() }),
  call: async () => {
    await runtime.connect(SERVER, { disableOAuth: true });
    emit({ sent: true }); // from here on, a failure no longer means nothing happened
    const options = { args: job.args, timeoutMs: job.timeoutMs, disableOAuth: true };
    return { result: await runtime.callTool(SERVER, job.tool, options) };
  },
  auth: async () => {
    await runtime.listTools(SERVER, {
      autoAuthorize: true,
      timeoutMs: job.timeoutMs,
      oauthSessionOptions: {
        suppressBrowserLaunch: true,
        onAuthorizationUrl: ({ authorizationUrl }) => emit({ authorizationUrl: String(authorizationUrl) }),
      },
    });
    await runtime.close(SERVER);
    return { tools: await listTools() };
  },
};

try {
  emit({ ok: true, ...(await jobs[job.op]()) });
} catch (error) {
  emit({ ok: false, error: error instanceof Error ? error.message : String(error) });
} finally {
  // A server that will not close must not keep this process alive.
  await Promise.race([runtime.close().catch(() => {}), new Promise((done) => setTimeout(done, 2_000))]);
  process.stdout.write("", () => process.exit(0));
}
