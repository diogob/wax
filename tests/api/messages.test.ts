import { after, describe, it } from "node:test";
import { expect } from "@std/expect";
import { closeSql } from "../harness/db.ts";
import { correspondent, setSenderStatus, storeMessage } from "../harness/keys.ts";

after(closeSql);

describe("inbox", () => {
  describe("when a new sender wrote", () => {
    it("lists the message with status new", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const { id } = await storeMessage(sender, recipient);

      const result = await recipient.client.rpc("inbox");

      expect(result.data).toEqual([
        expect.objectContaining({ id, sender: sender.username, status: "new" }),
      ]);
    });
  });

  describe("when the sender is ignored", () => {
    it("lists none of their messages", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await storeMessage(sender, recipient);
      await setSenderStatus(recipient, sender, "ignored");

      const result = await recipient.client.rpc("inbox");

      expect(result.data).toEqual([]);
    });
  });

  describe("when an ignored sender is accepted again", () => {
    it("still hides messages sent while ignored", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");
      await storeMessage(sender, recipient);
      await setSenderStatus(recipient, sender, "accepted");

      const result = await recipient.client.rpc("inbox");

      expect(result.data).toEqual([]);
    });
  });
});

describe("outbox", () => {
  describe("when the recipient ignored the sender", () => {
    it("still lists the message", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");
      const { id } = await storeMessage(sender, recipient);

      const result = await sender.client.rpc("outbox");

      expect(result.data).toEqual([
        expect.objectContaining({ id, recipient: recipient.username }),
      ]);
    });
  });
});

describe("message", () => {
  describe("when the caller is the recipient and the sender is new", () => {
    it("fails with WX003", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const { id } = await storeMessage(sender, recipient);

      const result = await recipient.client.rpc("message", { id });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when the caller is the recipient and the sender is accepted", () => {
    it("returns the envelope", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const { id } = await storeMessage(sender, recipient);
      await setSenderStatus(recipient, sender, "accepted");

      const result = await recipient.client.rpc("message", { id });

      expect(result.data?.signed).toBe(`signed ${id}`);
    });
  });

  describe("when the caller is the sender", () => {
    it("returns the envelope", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const { id } = await storeMessage(sender, recipient);

      const result = await sender.client.rpc("message", { id });

      expect(result.data?.recipient).toBe(recipient.username);
    });
  });

  describe("when the caller is neither", () => {
    it("fails with WX003", async () => {
      const [sender, recipient, other] = await Promise.all([
        correspondent(),
        correspondent(),
        correspondent(),
      ]);
      const { id } = await storeMessage(sender, recipient);

      const result = await other.client.rpc("message", { id });

      expect(result.error?.code).toBe("WX003");
    });
  });
});

describe("set_sender_status", () => {
  describe("when the sender is the caller", () => {
    it("fails with WX003", async () => {
      const user = await correspondent();

      const result = await user.client.rpc("set_sender_status", {
        username: user.username,
        status: "accepted",
      });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when the status is already set", () => {
    it("succeeds", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");

      const result = await recipient.client.rpc("set_sender_status", {
        username: sender.username,
        status: "accepted",
      });

      expect(result.error).toBeNull();
    });
  });
});

describe("ignored_senders", () => {
  describe("when the caller ignored a sender", () => {
    it("lists them", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");

      const result = await recipient.client.rpc("ignored_senders");

      expect(result.data?.map((row) => row.username)).toEqual([sender.username]);
    });
  });

  describe("when the caller un-ignored a sender", () => {
    it("doesn't list them", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "ignored");
      await setSenderStatus(recipient, sender, "new");

      const result = await recipient.client.rpc("ignored_senders");

      expect(result.data).toEqual([]);
    });
  });
});

describe("mark_read", () => {
  describe("when the sender is not accepted", () => {
    it("fails with WX003", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      const { id } = await storeMessage(sender, recipient);

      const result = await recipient.client.rpc("mark_read", { id });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when the caller is the sender", () => {
    it("fails with WX003", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      const { id } = await storeMessage(sender, recipient);

      const result = await sender.client.rpc("mark_read", { id });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when the message is already read", () => {
    it("succeeds", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      const { id } = await storeMessage(sender, recipient);
      await recipient.client.rpc("mark_read", { id });

      const result = await recipient.client.rpc("mark_read", { id });

      expect(result.error).toBeNull();
    });
  });
});

describe("unread_count", () => {
  describe("when a new sender wrote", () => {
    it("counts the message", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await storeMessage(sender, recipient);

      const result = await recipient.client.rpc("unread_count");

      expect(result.data).toBe(1);
    });
  });

  describe("when the recipient accepted the sender after the message", () => {
    it("doesn't count it", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await storeMessage(sender, recipient);
      await setSenderStatus(recipient, sender, "accepted");

      const result = await recipient.client.rpc("unread_count");

      expect(result.data).toBe(0);
    });
  });

  describe("when an accepted sender wrote again", () => {
    it("counts the new message", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      await storeMessage(sender, recipient);

      const result = await recipient.client.rpc("unread_count");

      expect(result.data).toBe(1);
    });
  });

  describe("when the recipient opened the message", () => {
    it("doesn't count it", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      const { id } = await storeMessage(sender, recipient);
      await recipient.client.rpc("mark_read", { id });

      const result = await recipient.client.rpc("unread_count");

      expect(result.data).toBe(0);
    });
  });
});
