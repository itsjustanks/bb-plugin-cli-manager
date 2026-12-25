import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { ServerDefinition } from "./connection";
import { readJson, writePrivate } from "./files";

/** How an app takes its key. */
export interface AppKey {
  /** The header that carries it, or null for the usual `Authorization: Bearer`. */
  header: string | null;
  /** Its name in Env Catalog, or null when it is kept here. */
  saved: string | null;
}

/** The worker finds the key in this variable, so mcporter's settings file never holds it. */
export const KEY_VARIABLE = "CLI_MANAGER_APP_KEY";

export const withKey = (url: string, key: AppKey): ServerDefinition => ({
  baseUrl: url,
  headers: { [key.header ?? "Authorization"]: `$env:${KEY_VARIABLE}` },
});

export const headerValue = (key: AppKey, value: string) =>
  key.header || /^(bearer|basic)\s/i.test(value) ? value : `Bearer ${value}`;

/** Why this can't be sent as a key, or null. */
export function keyProblem(value: string, header: string | null): string | null {
  if (header !== null && !/^[A-Za-z0-9-]{1,60}$/.test(header)) return "Use a header name of letters, numbers and dashes, such as x-api-key.";
  if (!/^[\x21-\x7e]([\x20-\x7e]{0,8000}[\x21-\x7e])?$/.test(value)) return "That doesn't look like a key. Copy it again, on one line.";
  return null;
}

interface Sealed {
  salt: string;
  iv: string;
  tag: string;
  text: string;
}

/** Keeps each app's key encrypted in the app's own folder, with the same password as the sign-ins. */
export function createKeyStore(folder: (id: string) => string, password: () => Promise<string>) {
  const file = (id: string) => join(folder(id), "key.json");
  const secret = async (salt: Buffer) => Buffer.from(hkdfSync("sha256", await password(), salt, "cli-manager app key", 32));
  return {
    async save(id: string, value: string): Promise<void> {
      const [salt, iv] = [randomBytes(16), randomBytes(12)];
      const cipher = createCipheriv("aes-256-gcm", await secret(salt), iv).setAAD(Buffer.from(id));
      const text = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      const encode = (bytes: Buffer) => bytes.toString("base64");
      writePrivate(file(id), { salt: encode(salt), iv: encode(iv), tag: encode(cipher.getAuthTag()), text: encode(text) } satisfies Sealed);
    },
    forget: (id: string) => rmSync(file(id), { force: true }),
    async read(id: string): Promise<string> {
      const sealed = readJson<Sealed>(file(id));
      const lost = new Error("The saved key can't be read any more. Paste it again on the CLI Manager page.");
      if (!sealed) throw lost;
      const [salt, iv, tag, text] = [sealed.salt, sealed.iv, sealed.tag, sealed.text].map((part) => Buffer.from(part, "base64")) as [Buffer, Buffer, Buffer, Buffer];
      try {
        const decipher = createDecipheriv("aes-256-gcm", await secret(salt), iv).setAAD(Buffer.from(id)).setAuthTag(tag);
        return Buffer.concat([decipher.update(text), decipher.final()]).toString("utf8");
      } catch {
        throw lost; // the encryption key was cleared
      }
    },
  };
}
