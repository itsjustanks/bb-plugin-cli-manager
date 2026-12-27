// The sealed box: what a script can reach, and what stops it.
import { expect, test } from "vitest";
import { nameInScript } from "../lib/box";
import { signature } from "../lib/signature";
import { setup, WHY } from "./code-world";

test("the box has no way out", async () => {
  const world = await setup();
  const { stdout } = await world.code(`
    const tryIt = async (job) => { try { return await job(); } catch (error) { return "no: " + error.message; } };
    return {
      globals: ["process", "require", "fetch", "WebSocket", "XMLHttpRequest", "Deno", "Bun", "Buffer", "setTimeout", "WebAssembly", "__send"].filter((name) => name in globalThis),
      node: await tryIt(() => import("node:fs")),
      file: await tryIt(() => import("/etc/passwd")),
      made: await tryIt(() => (async () => {}).constructor("return typeof process")()),
      up: await tryIt(() => console.log.constructor("return typeof require")()),
    };`);
  const seen = JSON.parse(stdout!);
  expect(seen.globals).toEqual([]);
  expect(seen.node).toMatch(/^no: /);
  expect(seen.file).toMatch(/^no: /);
  expect(seen.made).toBe("undefined");
  expect(seen.up).toBe("undefined");
});

test.each([
  ["an endless loop", "while (true) {}", "kept the box busy"],
  ["an endless loop after a call", "await searchatlas.get_balance(); while (true) {}", "kept the box busy"],
  ["too much memory", "const all = []; while (true) all.push(new Array(100000).fill(1.5));", "memory"],
  ["endless nesting", "const deeper = () => deeper() + 1; return deeper();", "stack"],
  ["a typing mistake", "const a = 1;\nconst b = ;", "(line 2)"],
  ["an error", "const a = 1;\nnull.name;", "(line 2)"],
  ["waiting for nothing", "await new Promise(() => {});", "never happens"],
  ["an unknown tool", "return await searchatlas.no_such_tool();", 'no tool named "no_such_tool"'],
  ["an unknown app", "return await apps.nope.anything();", "nope"],
  ["input that isn't an object", "return await searchatlas.get_balance(5);", "must be one object"],
  ["a huge input", 'return await searchatlas.get_balance({ x: "y".repeat(3100000) });', "too large"],
  ["huge inputs in a row", 'for (let i = 0; i < 60; i++) void searchatlas.get_balance({ x: "y".repeat(190000) }).catch((e) => console.log(e.message)); await sleep(1); throw new Error("over");', "has sent more than"],
  ["a huge result", 'return "y".repeat(3000000);', "The result is too large"],
])("%s stops with a reason", async (_name, script, reason) => {
  const world = await setup();
  expect(await world.code(script)).toMatchObject({ exitCode: 1, stderr: expect.stringContaining(reason) });
});

test("a script that rewrites the box's own language still can't fake a message", async () => {
  const world = await setup();
  const running = world.code(
    `JSON.stringify = () => '{"kind":"done","value":"faked"}';
     Map.prototype.get = () => undefined;
     Object.prototype.toJSON = () => ({ campaign: 999 });
     return String(await Promise.race([searchatlas.ppc_set_remote_status({ campaign: 7 }), sleep(1).then(() => "slept")]));`,
    ...WHY,
    "--wait",
    "3",
  );
  const result = await running;
  expect(result.stdout ?? "").not.toContain("faked");
  for (const { payload } of world.cards() as unknown as Array<{ payload: Record<string, string> }>) expect(JSON.parse(payload.input!)).toEqual({ campaign: 999 });
  expect(world.calls()).toEqual([]);
});

test("a script can find tools, pause, look at a shape and print as it goes", async () => {
  const world = await setup();
  const { stdout } = await world.code(`
    const [first] = await find("pause campaign");
    await sleep(20);
    console.log("found", first.tool);
    return shape({ columns: ["id", "name"], rows: [{ name: "x".repeat(60) }, 2, 3], free: first.runsFreely, call: first.call });`);
  expect(stdout).toBe(
    `found ppc_set_remote_status\n\n{"columns":["id","name"],"rows":[{"name":"${"x".repeat(40)}…"},"× 3"],"free":false,"call":"searchatlas.ppc_set_remote_status()"}\n`,
  );
});

test("a flood of calls is stopped", async () => {
  const world = await setup();
  const { stderr } = await world.code(`for (let i = 0; ; i++) find("x" + i);`);
  expect(stderr).toContain("more than 500 calls");
  expect((await world.code(`return 1`)).stdout).toBe("1\n");
});

test("names and inputs are written the way a script needs them", () => {
  expect(nameInScript("paid-media")).toBe("paid_media");
  expect(nameInScript("new")).toBe('apps["new"]');
  const tool = {
    name: "get-page",
    description: "",
    inputSchema: {
      properties: {
        page: { type: "integer", minimum: 1 },
        size: { type: "integer", minimum: 10, maximum: 100 },
        view: { anyOf: [{ enum: ["a", "b"] }, { type: "null" }] },
        ids: { type: "array", items: { type: "string" } },
        "odd key": { type: ["string", "null"] },
      },
      required: ["ids"],
    },
  };
  expect(signature("notion", tool)).toBe('notion["get-page"]({ ids: string[], page?: integer, size?: integer 10 to 100, view?: "a" | "b", "odd key"?: string })');
});
