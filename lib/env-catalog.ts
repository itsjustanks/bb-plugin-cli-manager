import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const PLUGIN = "env-catalog";
const listSchema = z.object({
  variables: z.array(
    z.looseObject({
      name: z.string(),
      kind: z.string(),
      service: z.string().nullish(),
      policy: z.looseObject({ mode: z.string() }).nullish(),
    }),
  ),
});
const valueSchema = z.looseObject({ value: z.string().nullable() });

/**
 * Keys the user keeps in the Env Catalog plugin, if they have it. CLI Manager
 * remembers only a key's name and reads it when it is needed, so a key that is
 * changed there works here too. Protected entries are never lent out.
 */
export const createEnvCatalog = (bb: BbPluginApi) => ({
  /** Null without Env Catalog. */
  async names(): Promise<Array<{ name: string; service: string | null }> | null> {
    const found = await bb.sdk.plugins
      .callRpc({ pluginId: PLUGIN, method: "env_list", input: { kind: "secret" }, outputSchema: listSchema })
      .catch(() => null);
    return (
      found?.variables
        .filter(({ kind, policy }) => kind === "secret" && (policy?.mode ?? "ordinary") === "ordinary")
        .map(({ name, service }) => ({ name, service: service || null })) ?? null
    );
  },
  async read(name: string): Promise<string> {
    const found = await bb.sdk.plugins
      .callRpc({ pluginId: PLUGIN, method: "env_get_value", input: { name }, outputSchema: valueSchema })
      .catch(() => null); // never the reason: it may quote the entry
    if (found?.value) return found.value;
    throw new Error(`Env Catalog can't give CLI Manager the key "${name}". It may be gone or protected.`);
  },
});
export type EnvCatalog = ReturnType<typeof createEnvCatalog>;
