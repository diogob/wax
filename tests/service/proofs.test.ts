import { after, describe, it } from "node:test";
import { expect } from "@std/expect";
import { createTestUser } from "../harness/clients.ts";
import { as, closeSql, uniqueUsername } from "../harness/db.ts";
import {
  addProof,
  createChallenge,
  placeholderKey,
  publish,
  publishFirstKey,
  revoke,
  uniqueFingerprint,
  userWithName,
} from "../harness/keys.ts";

after(closeSql);

describe("signer", () => {
  describe("when the user has a username and a current key", () => {
    it("returns both and the armored key", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);

      const result = await as(
        { role: "service_role" },
        (tx) => tx`select * from service.signer(${user.id})`,
      );

      expect(result[0]).toEqual({
        username: user.username,
        fingerprint,
        public_key: placeholderKey,
      });
    });
  });

  describe("when the user's current key is revoked", () => {
    it("returns no row", async () => {
      const user = await userWithName();
      await revoke(user, await publishFirstKey(user));

      const result = await as(
        { role: "service_role" },
        (tx) => tx`select * from service.signer(${user.id})`,
      );

      expect(result.length).toBe(0);
    });
  });

  describe("when the user has no username", () => {
    it("returns no row", async () => {
      const user = await createTestUser();

      const result = await as(
        { role: "service_role" },
        (tx) => tx`select * from service.signer(${user.id})`,
      );

      expect(result.length).toBe(0);
    });
  });
});

describe("add_github_proof", () => {
  describe("when the fingerprint is the user's current key", () => {
    it("returns the proof's id", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);

      const result = await addProof(user, fingerprint);

      expect(result).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    });
  });

  describe("when User is not the user's username", () => {
    it("fails with bad_request", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);

      const result = addProof({ ...user, username: uniqueUsername() }, fingerprint);

      await expect(result).rejects.toMatchObject({ code: "WX003" });
    });
  });

  describe("when the fingerprint is a replaced key", () => {
    it("fails with conflict", async () => {
      const user = await userWithName();
      const first = await publishFirstKey(user);
      const second = uniqueFingerprint();
      await publish(user, await createChallenge(user.id, second), second, first);

      const result = addProof(user, first);

      await expect(result).rejects.toMatchObject({ code: "WX004" });
    });
  });

  describe("when the GitHub login is not valid", () => {
    it("fails with a check violation", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);

      const result = addProof(user, fingerprint, "-not-valid-");

      await expect(result).rejects.toMatchObject({ code: "23514" });
    });
  });

  describe("when called by a signed-in user", () => {
    it("is denied", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);

      const result = as(
        { role: "authenticated", userId: user.id },
        (tx) =>
          tx`select service.add_github_proof(
            ${user.id}, ${user.username}, 'octocat', ${fingerprint}, 'aa11', 'signed')`,
      );

      await expect(result).rejects.toMatchObject({ code: "42501" });
    });
  });
});
