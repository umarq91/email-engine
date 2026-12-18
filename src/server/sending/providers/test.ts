import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../../env";
import type { EmailProvider } from "./types";

/**
 * Local test provider. Writes the exact MIME message that would have been sent to
 * OUTBOX_DIR as an .eml file. It never opens a network connection and nothing is delivered.
 * Sends through it are stored with is_test = true and labelled "Simulated" in the UI.
 */
export const testProvider: EmailProvider = {
  kind: "test",
  async send(_account, raw, meta) {
    if (!env().ENABLE_TEST_SENDING) {
      throw new Error("Local test sending is disabled (ENABLE_TEST_SENDING=false)");
    }
    const dir = path.resolve(env().OUTBOX_DIR);
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeTo = meta.to.replace(/[^a-z0-9@._-]/gi, "_");
    await writeFile(path.join(dir, `${stamp}_${safeTo}_${meta.messageId}.eml`), raw, "utf8");
    return { providerMessageId: `test-${meta.messageId}`, simulated: true };
  },
};
