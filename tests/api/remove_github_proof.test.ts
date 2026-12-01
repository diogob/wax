import { after, describe, it } from "node:test";
import { expect } from "@std/expect";
import { anonClient } from "../harness/clients.ts";
import { closeSql } from "../harness/db.ts";
import { addProof, publishFirstKey, userWithName } from "../harness/keys.ts";

after(closeSql);

describe("remove_github_proof", () => {
  describe("when the proof is the caller's", () => {
    it("succeeds", async () => {
      const user = await userWithName();
      const id = await addProof(user, await publishFirstKey(user));

      const result = await user.client.rpc("remove_github_proof", { id });

      expect(result.error).toBeNull();
    });
  });

  describe("when the proof was already removed", () => {
    it("succeeds again", async () => {
      const user = await userWithName();
      const id = await addProof(user, await publishFirstKey(user));
      await user.client.rpc("remove_github_proof", { id });

      const result = await user.client.rpc("remove_github_proof", { id });

      expect(result.error).toBeNull();
    });
  });

  describe("when the proof is another user's", () => {
    it("fails with bad_request", async () => {
      const owner = await userWithName();
      const id = await addProof(owner, await publishFirstKey(owner));
      const user = await userWithName();

      const result = await user.client.rpc("remove_github_proof", { id });

      expect(result.error?.code).toBe("WX003");
    });
  });

  describe("when not signed in", () => {
    it("is denied", async () => {
      const owner = await userWithName();
      const id = await addProof(owner, await publishFirstKey(owner));

      const result = await anonClient().rpc("remove_github_proof", { id });

      expect(result.error?.code).toBe("42501");
    });
  });
});
