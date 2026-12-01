// Deleting an account: the Wax rows first (service.delete_account), then the key files that
// weren't revoked, then the auth user. Each step is safe to repeat, so resending the request
// after a failure finishes the job. Rules: docs/contracts.md "## Accounts".
import type { ServiceClient } from "../_glue/db.ts";
import { fromRpc, WaxError } from "./errors.ts";

// Only purgeAccount makes a DeletedAccount: it is branded with a symbol that is not exported.
const purged: unique symbol = Symbol("purged");

/** An account whose Wax rows are gone; its key files and auth user may remain. */
type DeletedAccount = {
  readonly userId: string;
  readonly keyFiles: string[];
  readonly [purged]: true;
};

/** Deletes the user's Wax rows. `username` is what they typed to confirm. */
async function purgeAccount(
  service: ServiceClient,
  userId: string,
  username: string,
): Promise<DeletedAccount> {
  const { data, error } = await service.rpc("delete_account", { user_id: userId, username });
  if (error) throw fromRpc(error);
  return { userId, keyFiles: data, [purged]: true };
}

/** Removes the key files and the auth user. Fails with `unavailable` (retry) if either fails. */
async function removeAccount(service: ServiceClient, account: DeletedAccount): Promise<void> {
  if (account.keyFiles.length > 0) {
    const { error } = await service.storage.from("keys").remove(account.keyFiles);
    if (error) {
      console.error(error);
      throw new WaxError("unavailable", "your data is deleted, but not your key files; retry");
    }
  }
  const { error } = await service.auth.admin.deleteUser(account.userId);
  // Already deleted by an earlier attempt.
  if (error && error.status !== 404) {
    console.error(error);
    throw new WaxError("unavailable", "your data is deleted, but not your sign-in; retry");
  }
}

export { purgeAccount, removeAccount };
export type { DeletedAccount };
