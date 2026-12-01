import { after, describe, it } from "node:test";
import { expect } from "@std/expect";
import { anonClient } from "../harness/clients.ts";
import { closeSql, uid } from "../harness/db.ts";
import { publishFirstKey, revoke, userWithName } from "../harness/keys.ts";

after(closeSql);

describe("search", () => {
  describe("when the query is a prefix of a username", () => {
    it("returns the user", async () => {
      const user = await userWithName();

      const result = await anonClient().rpc("search", { query: user.username.slice(0, 12) });

      expect(result.data?.map((row) => row.username)).toContain(user.username);
    });
  });

  describe("when the query is part of a username but not a prefix", () => {
    it("doesn't return the user", async () => {
      const user = await userWithName();

      const result = await anonClient().rpc("search", { query: user.username.slice(1, 12) });

      expect(result.data?.map((row) => row.username)).not.toContain(user.username);
    });
  });

  describe("when the query has uppercase letters", () => {
    it("matches case-insensitively", async () => {
      const user = await userWithName();

      const result = await anonClient().rpc("search", {
        query: user.username.slice(0, 12).toUpperCase(),
      });

      expect(result.data?.map((row) => row.username)).toContain(user.username);
    });
  });

  describe("when the query has an underscore", () => {
    it("matches it literally", async () => {
      const prefix = `s${uid().slice(0, 10)}`;
      await userWithName(`${prefix}xb`);

      const result = await anonClient().rpc("search", { query: `${prefix}_` });

      expect(result.data).toEqual([]);
    });
  });

  describe("when the query has characters a username can't have", () => {
    it("returns nothing", async () => {
      const query = "a%";

      const result = await anonClient().rpc("search", { query });

      expect(result.data).toEqual([]);
    });
  });

  describe("when the user's current key is revoked", () => {
    it("returns no fingerprint", async () => {
      const user = await userWithName();
      await revoke(user, await publishFirstKey(user));

      const result = await anonClient().rpc("search", { query: user.username });

      expect(result.data?.[0]?.fingerprint).toBeNull();
    });
  });

  describe("when the user has a current key", () => {
    it("returns its fingerprint", async () => {
      const user = await userWithName();
      const fingerprint = await publishFirstKey(user);

      const result = await anonClient().rpc("search", { query: user.username });

      expect(result.data?.[0]?.fingerprint).toBe(fingerprint);
    });
  });

  describe("when more than 20 usernames match", () => {
    it("returns 20", async () => {
      const prefix = `m${uid().slice(0, 10)}`;
      await Promise.all(
        Array.from({ length: 21 }, (_, index) => userWithName(`${prefix}${index}`)),
      );

      const result = await anonClient().rpc("search", { query: prefix });

      expect(result.data?.length).toBe(20);
    });
  });
});
