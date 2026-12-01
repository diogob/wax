import { after, describe, it } from "node:test";
import { expect } from "@std/expect";
import { anonClient, createTestUser } from "../harness/clients.ts";
import { as, closeSql } from "../harness/db.ts";
import {
  addProof,
  correspondent,
  createChallenge,
  publish,
  publishFirstKey,
  revoke,
  setSenderStatus,
  storeMessage,
  uniqueFingerprint,
  userWithName,
} from "../harness/keys.ts";

after(closeSql);

function deleteAccount(user: { id: string }, username: string) {
  return as({ role: "service_role" }, async (tx) => {
    const [row] = await tx`select service.delete_account(${user.id}, ${username}) as files`;
    return row!.files as string[];
  });
}

describe("delete_account", () => {
  describe("when the username is not the user's", () => {
    it("fails with WX003", async () => {
      const user = await userWithName();

      const result = deleteAccount(user, "someone-else");

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });

  describe("when the user replaced a revoked key", () => {
    it("returns only the file of the key that isn't revoked", async () => {
      const user = await userWithName();
      const first = await publishFirstKey(user);
      await revoke(user, first);
      const second = uniqueFingerprint();
      await publish(user, await createChallenge(user.id, second), second);

      const result = await deleteAccount(user, user.username);

      expect(result).toEqual([`${second}.asc`]);
    });
  });

  describe("when the account is already deleted", () => {
    it("returns the same files", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);
      await deleteAccount(user, user.username);

      const result = await deleteAccount(user, user.username);

      expect(result).toEqual([`${fingerprint}.asc`]);
    });
  });

  describe("when the user had a key and a proof", () => {
    it("leaves no profile", async () => {
      const user = await userWithName();
      await addProof(user, await publishFirstKey(user));
      await deleteAccount(user, user.username);

      const result = await anonClient().rpc("profile", { username: user.username });

      expect(result.data?.username).toBeNull();
    });
  });

  describe("when someone else claims the deleted username", () => {
    it("fails with WX004", async () => {
      const user = await userWithName();
      await deleteAccount(user, user.username);
      const other = await createTestUser();

      const result = await other.client.rpc("claim_username", { name: user.username });

      expect(result.error?.code).toBe("WX004");
    });
  });

  describe("when the user had sent a message", () => {
    it("removes it from the recipient's inbox", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await storeMessage(sender, recipient);
      await setSenderStatus(recipient, sender, "accepted");
      await deleteAccount(sender, sender.username);

      const result = await recipient.client.rpc("inbox");

      expect(result.data).toEqual([]);
    });
  });

  describe("when the user had a read message", () => {
    it("erases the account", async () => {
      const [sender, recipient] = await Promise.all([correspondent(), correspondent()]);
      await setSenderStatus(recipient, sender, "accepted");
      const { id } = await storeMessage(sender, recipient);
      await recipient.client.rpc("mark_read", { id });

      const result = deleteAccount(recipient, recipient.username);

      await expect(result).resolves.toEqual([`${recipient.fingerprint}.asc`]);
    });
  });
});
