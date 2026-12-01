import { after, describe, it } from "node:test";
import { expect } from "@std/expect";
import { as, closeSql, sql } from "../harness/db.ts";
import {
  correspondent,
  createChallenge,
  placeholderKey,
  publish,
  revoke,
  setSenderStatus,
  storeMessage,
  uniqueFingerprint,
  userWithName,
} from "../harness/keys.ts";

after(closeSql);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe("store_message", () => {
  describe("when the sender is new to the recipient", () => {
    it("asks to email the recipient", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);

      const result = await storeMessage(sender, recipient);

      expect(result).toMatchObject({ notify: true, email: recipient.email });
    });
  });

  describe("when the same envelope is sent again before the email went out", () => {
    it("asks to email again", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const first = await storeMessage(sender, recipient);

      const result = await storeMessage(sender, recipient, { id: first.id });

      expect(result.notify).toBe(true);
    });
  });

  describe("when the same envelope is sent again after the email went out", () => {
    it("does not email again", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const first = await storeMessage(sender, recipient);
      await as({ role: "service_role" }, (tx) => tx`select service.message_notified(${first.id})`);

      const result = await storeMessage(sender, recipient, { id: first.id });

      expect(result.notify).toBe(false);
    });
  });

  describe("when the Id was used for another message", () => {
    it("fails with WX004", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      const first = await storeMessage(sender, recipient);

      const result = storeMessage(sender, recipient, { id: first.id, signed: "other" });

      await expect(result).rejects.toMatchObject({ code: "WX004" });
    });
  });

  describe("when a new sender's previous message is unread", () => {
    it("fails with WX004 (one knock)", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await storeMessage(sender, recipient);

      const result = storeMessage(sender, recipient);

      await expect(result).rejects.toMatchObject({ code: "WX004" });
    });
  });

  describe("when the sender was set back to new after their message was read", () => {
    it("stores the next message", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await storeMessage(sender, recipient);
      await setSenderStatus(recipient, sender, "accepted");
      await setSenderStatus(recipient, sender, "new");

      const result = await storeMessage(sender, recipient);

      expect(result.notify).toBe(true);
    });
  });

  describe("when the sender is accepted", () => {
    it("stores every message and asks to email", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      await storeMessage(sender, recipient);

      const result = await storeMessage(sender, recipient);

      expect(result.notify).toBe(true);
    });
  });

  describe("when the sender is ignored", () => {
    it("stores the message without email", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");

      const result = await storeMessage(sender, recipient);

      expect(result.notify).toBe(false);
    });
  });

  describe("when an ignored sender already has 10 hidden messages", () => {
    it("drops the next one", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");
      for (let count = 0; count < 10; count++) await storeMessage(sender, recipient);
      const dropped = await storeMessage(sender, recipient);

      const result = await sender.client.rpc("message", { id: dropped.id });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when the sender was ignored more than 30 days ago", () => {
    it("drops the message", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await sql()`
        insert into private.sender_statuses (recipient_id, sender_id, status, created_at)
        values (${recipient.id}, ${sender.id}, 'ignored', now() - interval '31 days')`;
      const dropped = await storeMessage(sender, recipient);

      const result = await sender.client.rpc("message", { id: dropped.id });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when From is not the sender's username", () => {
    it("fails with WX003", async () => {
      const [sender, recipient, other] = await Promise.all([
        correspondent(),
        correspondent(),
        correspondent(),
      ]);

      const result = storeMessage({ ...sender, username: other.username }, recipient);

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });

  describe("when the recipient has no published key", () => {
    it("fails with WX003", async () => {
      const sender = await correspondent();
      const recipient = { ...await userWithName(), fingerprint: uniqueFingerprint() };

      const result = storeMessage(sender, recipient);

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });

  describe("when the recipient's key was revoked", () => {
    it("fails with WX003", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await revoke(recipient, recipient.fingerprint);

      const result = storeMessage(sender, recipient);

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });

  describe("when the recipient replaced their key meanwhile", () => {
    it("fails with WX004", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const next = uniqueFingerprint();
      await publish(
        recipient,
        await createChallenge(recipient.id, next),
        next,
        recipient.fingerprint,
      );

      const result = storeMessage(sender, recipient);

      await expect(result).rejects.toMatchObject({ code: "WX004" });
    });
  });

  describe("when Sent is more than 10 minutes ago", () => {
    it("fails with WX003", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);

      const result = storeMessage(sender, recipient, { sent: minutesAgo(11) });

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });

  describe("when the sender writes to themselves", () => {
    it("fails with WX003", async () => {
      const sender = await correspondent();

      const result = storeMessage(sender, sender);

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });
});

describe("correspondents", () => {
  describe("when both users have a current key", () => {
    it("returns both usernames and fingerprints", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);

      const result = await as(
        { role: "service_role" },
        (tx) => tx`select * from service.correspondents(${sender.id}, ${recipient.username})`,
      );

      expect(result[0]).toEqual({
        sender: sender.username,
        sender_fingerprint: sender.fingerprint,
        sender_public_key: placeholderKey,
        recipient: recipient.username,
        recipient_fingerprint: recipient.fingerprint,
        recipient_public_key: placeholderKey,
      });
    });
  });

  describe("when the recipient has no key", () => {
    it("returns no row", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), userWithName()]);

      const result = await as(
        { role: "service_role" },
        (tx) => tx`select * from service.correspondents(${sender.id}, ${recipient.username})`,
      );

      expect(result.length).toBe(0);
    });
  });
});
