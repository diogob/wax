import { after, before, describe, it } from "node:test";
import { expect } from "@std/expect";
import { serviceClient } from "../../supabase/functions/_glue/db.ts";
import {
  keyFileName,
  messageCommand,
  messageFileName,
  notifyRecipient,
  readCorrespondents,
  type SendEmail,
  storeMessage,
  verifyMessage,
} from "../../supabase/functions/_domain/messages.ts";
import { buildMessage } from "../../supabase/functions/_domain/statements.ts";
import {
  clearsign,
  createGpgKey,
  decrypt,
  type GpgKey,
  importKey,
  killAgent,
  runUserCommand,
  signEncrypt,
} from "../harness/gpg.ts";
import { publishGpgKey } from "../harness/keys.ts";

const origin = "http://127.0.0.1:5173";
const keys: GpgKey[] = [];

before(async () => {
  keys.push(
    ...await Promise.all(Array.from({ length: 20 }, (_, index) => createGpgKey(`User${index}`))),
  );
});
after(async () => {
  await Promise.all(keys.map(killAgent));
});

// Each test publishes its own keys (fingerprints are unique), so each takes them from the pool.
let next = 0;
async function published() {
  const key = keys[next++]!;
  return { key, ...await publishGpgKey(key) };
}

async function correspondents() {
  const [sender, recipient] = await Promise.all([published(), published()]);
  const looked = await readCorrespondents(serviceClient(), sender.userId, recipient.username);
  return { sender, recipient, looked };
}

type Pair = Awaited<ReturnType<typeof correspondents>>;

// The sender runs the command next to the recipient's downloaded key file and types `text`.
function sendWithCommand({ sender, recipient, looked }: Pair, text: string, siteOrigin = origin) {
  const id = crypto.randomUUID();
  return runUserCommand(sender.key, messageCommand(looked, siteOrigin, id), {
    files: {
      [keyFileName(recipient.username, recipient.key.fingerprint)]: recipient.key.publicKey,
    },
    typed: text,
    output: messageFileName(recipient.username, id),
  });
}

// An envelope built by hand around a body encrypted to `encryptTo`, clearsigned by `signer`.
async function handmade({ sender, recipient }: Pair, encryptTo: GpgKey[], signer: GpgKey) {
  const body = await signEncrypt(sender.key, encryptTo, "hello");
  const envelope = buildMessage({
    origin,
    from: sender.username,
    to: recipient.username,
    id: crypto.randomUUID(),
    sent: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    body,
  });
  return clearsign(signer, envelope);
}

// Collects the emails instead of sending them.
function mailbox() {
  const sent: Parameters<SendEmail>[0][] = [];
  const sendEmail: SendEmail = (email) => {
    sent.push(email);
    return Promise.resolve();
  };
  return { sent, sendEmail };
}

describe("readCorrespondents", () => {
  describe("when the recipient does not exist", () => {
    it("fails with bad_request", async () => {
      const sender = await published();

      const result = readCorrespondents(serviceClient(), sender.userId, "nobody-here");

      await expect(result).rejects.toMatchObject({ code: "bad_request" });
    });
  });
});

describe("messageCommand", () => {
  describe("when the sender runs it and types a message", () => {
    it("writes an envelope whose body the recipient decrypts to that text", async () => {
      const pair = await correspondents();
      const signed = await sendWithCommand(pair, "Hi Bob\n");
      const message = await verifyMessage(serviceClient(), pair.sender.userId, origin, signed);
      await importKey(pair.recipient.key, pair.sender.key.publicKey);

      const result = await decrypt(pair.recipient.key, message.envelope.body);

      expect(result).toBe("Hi Bob\n");
    });
  });
});

describe("verifyMessage", () => {
  describe("when the envelope comes from the command", () => {
    it("returns it addressed to the recipient", async () => {
      const pair = await correspondents();
      const signed = await sendWithCommand(pair, "hello");

      const result = await verifyMessage(serviceClient(), pair.sender.userId, origin, signed);

      expect(result.envelope.to).toBe(pair.recipient.username);
    });
  });

  describe("when the body is not encrypted to the sender", () => {
    it("fails with bad_request", async () => {
      const pair = await correspondents();
      const signed = await handmade(pair, [pair.recipient.key], pair.sender.key);

      const result = verifyMessage(serviceClient(), pair.sender.userId, origin, signed);

      await expect(result).rejects.toThrow("not encrypted to key");
    });
  });

  describe("when the envelope is signed by another key", () => {
    it("fails with bad_request", async () => {
      const pair = await correspondents();
      const other = keys[next++]!;
      const signed = await handmade(pair, [pair.recipient.key, pair.sender.key], other);

      const result = verifyMessage(serviceClient(), pair.sender.userId, origin, signed);

      await expect(result).rejects.toThrow("signature is not valid");
    });
  });

  describe("when the envelope is for another site", () => {
    it("fails with bad_request", async () => {
      const pair = await correspondents();
      const signed = await sendWithCommand(pair, "hello", "https://evil.example");

      const result = verifyMessage(serviceClient(), pair.sender.userId, origin, signed);

      await expect(result).rejects.toThrow("another site");
    });
  });
});

describe("storeMessage", () => {
  describe("when the message was stored and the email sent", () => {
    it("returns no notice for the same file", async () => {
      const pair = await correspondents();
      const message = await verifyMessage(
        serviceClient(),
        pair.sender.userId,
        origin,
        await sendWithCommand(pair, "hello"),
      );
      const notice = await storeMessage(serviceClient(), pair.sender.userId, message);
      await notifyRecipient(serviceClient(), notice!, origin, mailbox().sendEmail);

      const result = await storeMessage(serviceClient(), pair.sender.userId, message);

      expect(result).toBeNull();
    });
  });
});

describe("notifyRecipient", () => {
  describe("when the sender is new", () => {
    it("emails the recipient", async () => {
      const pair = await correspondents();
      const message = await verifyMessage(
        serviceClient(),
        pair.sender.userId,
        origin,
        await sendWithCommand(pair, "hello"),
      );
      const notice = await storeMessage(serviceClient(), pair.sender.userId, message);
      const { sent, sendEmail } = mailbox();

      await notifyRecipient(serviceClient(), notice!, origin, sendEmail);

      expect(sent).toEqual([
        expect.objectContaining({
          to: pair.recipient.email,
          subject: `New Wax message from @${pair.sender.username}`,
        }),
      ]);
    });
  });

  describe("when the email fails", () => {
    it("fails with unavailable", async () => {
      const pair = await correspondents();
      const message = await verifyMessage(
        serviceClient(),
        pair.sender.userId,
        origin,
        await sendWithCommand(pair, "hello"),
      );
      const notice = await storeMessage(serviceClient(), pair.sender.userId, message);

      const result = notifyRecipient(
        serviceClient(),
        notice!,
        origin,
        () => Promise.reject(new Error("down")),
      );

      await expect(result).rejects.toMatchObject({ code: "unavailable" });
    });
  });
});
