import { after, before, describe, it } from "node:test";
import { expect } from "@std/expect";
import { closeSql } from "../harness/db.ts";
import { correspondent, setSenderStatus, storeMessage } from "../harness/keys.ts";
import { listen, type Listener } from "../harness/realtime.ts";

const listeners: Listener[] = [];

// After a database reset, Realtime starts reading broadcasts only once someone subscribes, and
// may miss the first ones: ping a throwaway inbox until an event gets through.
before(async () => {
  const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
  const inbox = await listen(recipient.client, `inbox:${recipient.id}`);
  for (let attempt = 0; attempt < 20; attempt++) {
    await setSenderStatus(recipient, sender, attempt % 2 ? "accepted" : "new");
    if (await inbox.changed(500)) break;
  }
  await inbox.close();
});

after(async () => {
  await Promise.all(listeners.map((listener) => listener.close()));
  await closeSql();
});

async function listenToInbox(user: Awaited<ReturnType<typeof correspondent>>) {
  const listener = await listen(user.client, `inbox:${user.id}`);
  listeners.push(listener);
  return listener;
}

describe("inbox channel", () => {
  describe("when a message arrives", () => {
    it("tells the recipient", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const inbox = await listenToInbox(recipient);
      await storeMessage(sender, recipient);

      const result = await inbox.changed();

      expect(result).toBe(true);
    });
  });

  describe("when a message from an ignored sender arrives", () => {
    it("tells no one", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");
      const inbox = await listenToInbox(recipient);
      await storeMessage(sender, recipient);

      const result = await inbox.changed(1500);

      expect(result).toBe(false);
    });
  });

  describe("when the recipient opens a message", () => {
    it("tells the recipient's other tabs", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      const { id } = await storeMessage(sender, recipient);
      const inbox = await listenToInbox(recipient);
      await recipient.client.rpc("mark_read", { id });

      const result = await inbox.changed();

      expect(result).toBe(true);
    });
  });

  describe("when someone subscribes to another user's inbox", () => {
    it("is refused", async () => {
      const [snoop, owner] = await Promise.all([correspondent(), correspondent()]);

      const result = listen(snoop.client, `inbox:${owner.id}`);

      await expect(result).rejects.toBeDefined();
    });
  });
});
