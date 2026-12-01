import { after, before, describe, it } from "node:test";
import { expect } from "@std/expect";
import { serviceClient } from "../../supabase/functions/_glue/db.ts";
import { purgeAccount, removeAccount } from "../../supabase/functions/_domain/accounts.ts";
import { writeKeyFile } from "../../supabase/functions/_domain/keys.ts";
import { adminClient } from "../harness/clients.ts";
import { closeSql } from "../harness/db.ts";
import { createGpgKey, type GpgKey, killAgent } from "../harness/gpg.ts";
import { publishGpgKey } from "../harness/keys.ts";

let keys: GpgKey[] = [];

before(async () => {
  keys = await Promise.all(["One", "Two", "Three", "Four"].map((name) => createGpgKey(name)));
});
after(async () => {
  await Promise.all(keys.map(killAgent));
  await closeSql();
});

// A user with a published key and its key file, as publish-key leaves them.
async function userWithKeyFile(key: GpgKey) {
  const user = await publishGpgKey(key);
  await writeKeyFile(serviceClient(), key.fingerprint, key.publicKey);
  return user;
}

describe("purgeAccount", () => {
  describe("when the username is not the caller's", () => {
    it("fails with bad_request", async () => {
      const user = await publishGpgKey(keys[0]!);

      const result = purgeAccount(serviceClient(), user.userId, "someone-else");

      await expect(result).rejects.toMatchObject({ code: "bad_request" });
    });
  });
});

describe("removeAccount", () => {
  describe("when the account was purged", () => {
    it("removes the key file", async () => {
      const user = await userWithKeyFile(keys[1]!);
      const account = await purgeAccount(serviceClient(), user.userId, user.username);
      await removeAccount(serviceClient(), account);

      const result = await serviceClient().storage.from("keys").exists(
        `${keys[1]!.fingerprint}.asc`,
      );

      expect(result.data).toBe(false);
    });
  });

  describe("when it already ran", () => {
    it("succeeds again", async () => {
      const user = await userWithKeyFile(keys[2]!);
      const account = await purgeAccount(serviceClient(), user.userId, user.username);
      await removeAccount(serviceClient(), account);

      const result = removeAccount(serviceClient(), account);

      await expect(result).resolves.toBeUndefined();
    });
  });

  describe("when the account was purged and removed", () => {
    it("leaves no auth user", async () => {
      const user = await publishGpgKey(keys[3]!);
      await removeAccount(
        serviceClient(),
        await purgeAccount(serviceClient(), user.userId, user.username),
      );

      const result = await adminClient().auth.admin.getUserById(user.userId);

      expect(result.data.user).toBeNull();
    });
  });
});
