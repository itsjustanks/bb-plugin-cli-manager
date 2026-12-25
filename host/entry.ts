// Runs on each machine: reads the records the agents keep there, and answers with sizes and names.
import { homedir } from "node:os";
import { join } from "node:path";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { recordsContract } from "../lib/use/contract";
import { createRecords } from "../lib/use/store";

let records: ReturnType<typeof createRecords> | undefined;

export default experimental_defineHostEntry({
  contract: recordsContract,
  handlers: {
    read(input, { experimental_paths, signal }) {
      records ??= createRecords({
        claude: join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects"),
        codex: join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions"),
        saved: experimental_paths.dataDir,
      });
      return records.read(input, signal);
    },
  },
});
