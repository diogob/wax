// Deletes the caller's account: profile, keys, proofs and messages. Revoked key files stay (they
// warn importers); the username can never be claimed again. The caller types their username to
// confirm. A retry after a partial failure finishes the job.
import { serviceClient } from "../_glue/db.ts";
import { purgeAccount, removeAccount } from "../_domain/accounts.ts";
import { json, readStrings, serveAuthenticated } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { username } = await readStrings(req, ["username"]);
  const service = serviceClient();
  const account = await purgeAccount(service, userId, username);
  await removeAccount(service, account);
  return json({ username });
});
