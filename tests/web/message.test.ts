import { after, before, describe, it } from "node:test";
import { expect } from "@std/expect";
import { serviceClient } from "../../supabase/functions/_glue/db.ts";
import {
  keyFileName,
  messageCommand,
  messageFileName,
  readCorrespondents,
} from "../../supabase/functions/_domain/messages.ts";
import { innerMessage } from "../../web/src/message.ts";
import {
  createGpgKey,
  decrypt,
  type GpgKey,
  importKey,
  killAgent,
  runUserCommand,
} from "../harness/gpg.ts";
import { publishGpgKey } from "../harness/keys.ts";

let sender: GpgKey;
let recipient: GpgKey;

before(async () => {
  [sender, recipient] = await Promise.all([createGpgKey("Sender"), createGpgKey("Recipient")]);
});
after(async () => {
  await Promise.all([killAgent(sender), killAgent(recipient)]);
});

describe("innerMessage", () => {
  describe("when given an envelope written by the message command", () => {
    it("returns a message the recipient decrypts to the typed text", async () => {
      const [from, to] = await Promise.all([publishGpgKey(sender), publishGpgKey(recipient)]);
      const looked = await readCorrespondents(serviceClient(), from.userId, to.username);
      const id = crypto.randomUUID();
      const signed = await runUserCommand(
        sender,
        messageCommand(looked, "http://127.0.0.1:5173", id),
        {
          files: { [keyFileName(to.username, recipient.fingerprint)]: recipient.publicKey },
          typed: "- dashes\nHi\n",
          output: messageFileName(to.username, id),
        },
      );
      await importKey(recipient, sender.publicKey);

      const result = await decrypt(recipient, innerMessage(signed)!);

      expect(result).toBe("- dashes\nHi\n");
    });
  });

  describe("when the text has no encrypted message", () => {
    it("returns null", () => {
      const signed = "-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\nhello\n";

      const result = innerMessage(signed);

      expect(result).toBeNull();
    });
  });
});
