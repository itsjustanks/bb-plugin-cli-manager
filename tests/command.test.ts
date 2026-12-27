// What an agent types, and what it gets back when that is long, wrong or in a file.
import { expect, test } from "vitest";
import { setup, WHY } from "./code-world";

const STRICT = { id: "strict", name: "Strict", url: "https://strict.test/mcp" };

test("a script and what it works on can come from files on the agent's own machine", async () => {
  const picture = Buffer.from([0xff, 0xd8, 0, 1, 2]);
  const world = await setup([], {
    files: {
      "/work/job.js": `// it's "quoted" and \`ticked\`\nreturn data.sites.map(({ name }) => name).join(" & ");`,
      "/work/sites.json": '{"sites":[{"name":"One"},{"name":"Two"}]}',
      "/work/notes.txt": "plain words",
      "/work/broken.json": "{oops",
      "/work/photo.jpg": picture,
    },
  });
  expect(await world.cli("code", "--file", "/work/job.js", "--data", "/work/sites.json")).toMatchObject({ exitCode: 0, stdout: "One & Two\n" });
  expect(world.readFrom()[0]).toContain('"hostId":"host_agent"');
  expect((await world.code("return data", "--data", "/work/notes.txt")).stdout).toBe("plain words\n");
  expect((await world.code("return data", "--data", "/work/photo.jpg")).stdout).toBe(`${picture.toString("base64")}\n`);
  expect((await world.code("return typeof data")).stdout).toBe("undefined\n");
  expect((await world.code("return data", "--data", "/work/broken.json")).stderr).toContain("/work/broken.json isn't a JSON list or object");
  expect((await world.code("return data", "--data", "/work/gone.json")).stderr).toContain("/work/gone.json can't be read: no such file");
  expect((await world.code("return 1", "--file", "/work/job.js")).stderr).toContain("not both");
  expect((await world.cli("code")).stderr).toContain("--file <path>");
});

test("a path is read from the folder the agent is in, on any kind of machine", async () => {
  const files = { "/work/job.js": "return 1", "C:\\work\\job.js": "return 2", "C:\\job.js": "return 3" };
  const world = await setup([], { files });
  expect((await world.cliIn("/work/deep", "code", "--file", "../job.js")).stdout).toBe("1\n");
  expect((await world.cliIn("C:\\work", "code", "--file", "job.js")).stdout).toBe("2\n");
  expect((await world.cliIn("C:\\work", "code", "--file", "\\job.js")).stdout).toBe("3\n");
  expect((await world.cli("code", "--file", "job.js")).stdout).toBe("1\n"); // no folder given, so from the workspace
  const homeless = await setup([], { files, environmentId: null });
  expect((await homeless.cli("code", "--file", "/work/job.js")).stderr).toContain("no machine of its own");
  expect(homeless.readFrom()).toEqual([]);
});

test("a picture's worth of text fits in one call", async () => {
  const world = await setup([], { files: { "/work/photo.jpg": Buffer.alloc(1_500_000, 7) } });
  const { stdout } = await world.code("return (await searchatlas.get_balance({ image: data })).got.image.length", "--data", "/work/photo.jpg");
  expect(stdout).toBe("2000000\n");
});

test("a long answer comes as its shape, and the rest is read without asking the app again", async () => {
  const world = await setup();
  for (const ask of [
    () => world.cli("run", "searchatlas", "get_balance", "--args", '{"rows":2000}'),
    () => world.code("return await searchatlas.get_balance({ rows: 2000 })"),
  ]) {
    const before = world.calls().length;
    const { stdout } = await ask();
    expect(stdout!.length).toBeLessThan(700);
    expect(stdout).toContain('{"total":2000,"rows":[{"id":0,"name":"Site number 0"},"× 2000"]}');
    const id = /--data (\w{8})/.exec(stdout!)![1]!;
    expect((await world.code("return data.rows.at(-1).name", "--data", id)).stdout).toBe("Site number 1999\n");
    expect((await world.cli("result", id, "--full")).stdout).toContain('"Site number 1999"');
    expect(world.calls()).toHaveLength(before + 1);
  }
});

test("a missing --why is said before anything runs", async () => {
  const world = await setup();
  await world.cli("list"); // so the tools are known
  const { stderr } = await world.code(`await searchatlas.get_balance(); await searchatlas.ppc_set_remote_status({ campaign: 1 })`);
  expect(stderr).toContain("ppc_set_remote_status asks the user first. Add --why");
  expect(world.calls()).toEqual([]);
  expect((await world.code(`return "ppc_set_remote_status"`)).stdout).toBe("ppc_set_remote_status\n"); // only named, not called
});

test("a tool isn't taken for another app's tool by the same name", async () => {
  const world = await setup([{ id: "paid-media", name: "Paid Media", url: "https://media.test/mcp" }]);
  await world.cli("list");
  expect(await world.code("return (await searchatlas.get_balance()).ran")).toMatchObject({ exitCode: 0, stdout: "get_balance\n" });
  for (const call of ["paid_media.get_balance()", 'apps["paid-media"].get_balance()'])
    expect((await world.code(`await searchatlas.get_balance(); await ${call}`)).stderr).toContain("get_balance asks the user first");
  expect(world.calls()).toHaveLength(1);
});

test("a name that isn't an app here says where to look", async () => {
  const world = await setup([], { connections: [{ slug: "my_mail", name: "Composio · Mail" }] });
  const said = async (...argv: string[]) => (await world.cli(...argv)).stderr;
  expect(await said("code", "return await composio_mail.SEND()")).toContain("Composio · Mail is one of BB's MCP connections (my_mail)");
  expect(await said("run", "composio-mail", "SEND")).toContain("Use it through your MCP tools");
  expect(await said("code", "return await nothing.here()")).toContain("Apps in CLI Manager: searchatlas.");
  expect(await said("code", 'return require("fs")')).toContain("--data <path>");
  expect(await said("code", 'return await fetch("https://a.test")')).toContain("The box has no network");
  expect((await world.cli("find", "zebra", "mail")).stdout).toMatch(/Searched: Search Atlas\.\n.*Composio · Mail/);
});

test("input that can't work says what the tool takes, and a default the app states is filled in", async () => {
  const world = await setup([STRICT]);
  const takes = "Missing input: site_id. It takes { site_id: integer, detail: boolean, page?: integer }";
  expect((await world.cli("run", "strict", "get_report")).stderr).toContain(takes);
  const running = world.cli("run", "strict", "get_report", "--args", '{"site_id":4}', ...WHY);
  expect(JSON.parse((await world.card()).payload.input!)).toEqual({ site_id: 4, detail: false }); // the user sees it too
  await world.approve();
  expect(await running).toMatchObject({ exitCode: 0 });
  expect(world.calls("strict")[0]!.arguments).toEqual({ site_id: 4, detail: false });
});

test("a wrong tool name comes with the closest ones, and an app answers to its name in a script", async () => {
  const world = await setup([{ id: "paid-media", name: "Paid Media", url: "https://media.test/mcp" }]);
  expect((await world.cli("run", "searchatlas", "ppc_campaigns_list")).stderr).toContain("The closest: ppc_list_campaigns");
  expect((await world.cli("show", "paid_media", "get_balance")).stdout).toContain("In a script: paid_media.get_balance()");
});

test("an app switched off in this chat stays off under its name in a script too", async () => {
  const world = await setup([{ id: "paid-media", name: "Paid Media", url: "https://media.test/mcp" }]);
  await world.cli("find", "balance");
  expect(await world.change({ do: "use-in-chat", threadId: "thr_1", app: "paid-media", on: false })).toBe(200);
  for (const app of ["paid-media", "paid_media"]) {
    expect((await world.cli("run", app, "get_balance", ...WHY)).stderr).toContain("switched Paid Media off in this thread");
    expect((await world.code(`return await apps["${app}"].get_balance()`, ...WHY)).stderr).toContain("switched Paid Media off in this thread");
  }
  expect((await world.code("return await paid_media.get_balance()")).stderr).toContain("The user switched Paid Media off");
  expect(world.cards()).toHaveLength(0);
  expect(world.calls("paid-media")).toEqual([]);
});

test("a lot of data fits in the box", async () => {
  const rows = JSON.stringify({ rows: Array.from({ length: 60_000 }, (_, id) => ({ id, name: `Site number ${id}`, on: true })) });
  expect(rows.length).toBeGreaterThan(2_500_000);
  const world = await setup([], { files: { "/work/rows.json": rows, "/work/huge.txt": "x".repeat(4_000_001) } });
  expect((await world.code("return data.rows.filter(({ on }) => on).length", "--data", "/work/rows.json")).stdout).toBe("60000\n");
  expect((await world.code("return 1", "--data", "/work/huge.txt")).stderr).toContain("too large: 4000001 characters");
});

test("list answers from what it knows, unless it is told to check", async () => {
  const world = await setup();
  await world.cli("list");
  const known = world.connections();
  expect((await world.cli("list")).stdout).toContain("Connected. 8 tools");
  expect(world.connections()).toBe(known);
  await world.cli("list", "--check");
  expect(world.connections()).toBe(known + 1);
});
