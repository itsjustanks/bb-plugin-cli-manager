import { nameInScript } from "./box";

const NOT_IN_BOX: Array<[names: string, advice: string]> = [
  ["require module exports process Buffer fs path __dirname", "The box has no files and no Node. To give the script a file, add `--data <path>` (`data` in the tool), and it arrives as `data`."],
  ["fetch XMLHttpRequest axios WebSocket Request URL", "The box has no network. A script can only call the apps' tools."],
  ["setTimeout setInterval setImmediate", "Use `await sleep(ms)` to pause."],
];
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** What to do about a name that means nothing here, as one or two plain sentences. */
export async function whereIs(
  name: string,
  { here, off, connections }: { here: Array<{ id: string }>; off: Array<{ id: string; name: string }>; connections: () => Promise<Array<{ slug: string; name: string }>> },
): Promise<string> {
  const advice = NOT_IN_BOX.find(([names]) => names.split(" ").includes(name))?.[1];
  if (advice) return advice;
  const switchedOff = off.find(({ id }) => plain(id) === plain(name));
  if (switchedOff) return `The user switched ${switchedOff.name} off in this thread, so don't use it here.`;
  const elsewhere = (await connections()).find((connection) => [connection.slug, connection.name].some((known) => plain(known) === plain(name)));
  if (elsewhere) return `${elsewhere.name} is one of BB's MCP connections (${elsewhere.slug}), not an app in CLI Manager. Use it through your MCP tools.`;
  return here.length > 0 ? `Apps in CLI Manager: ${here.map(({ id }) => nameInScript(id)).join(", ")}.` : "No app is connected in CLI Manager yet.";
}

/** The name an error is about, when it is one that isn't known here. */
export const unknownName = (error: string): string | undefined => {
  const found = /ReferenceError: '?([\w$]+)'? is not defined|There is no app "([^"]+)"/.exec(error);
  return found?.[1] ?? found?.[2];
};
