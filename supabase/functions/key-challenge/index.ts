// Step 1 of publishing a key: check the key and return the statement to sign with it.
import { fromRpc } from "../_domain/errors.ts";
import { serviceClient } from "../_glue/db.ts";
import { readKeyToPublish } from "../_domain/pgp.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";
import { buildKeyChallenge } from "../_domain/statements.ts";

serveAuthenticated(async (req, { userId }) => {
  const { publicKey } = await readStrings(req, ["publicKey"]);
  const key = await readKeyToPublish(publicKey);

  const { data, error } = await serviceClient().rpc("create_key_challenge", {
    user_id: userId,
    fingerprint: key.fingerprint,
  });
  if (error) throw fromRpc(error);
  const [row] = data;
  if (!row) throw new Error("create_key_challenge returned no row");

  const challenge = buildKeyChallenge({
    origin: siteUrl(),
    user: row.username,
    fingerprint: key.fingerprint,
    nonce: row.nonce,
    expires: new Date(row.expires_at).toISOString().replace(/\.\d+Z$/, "Z"),
  });
  // userIds: shown before publishing, since they become public.
  return json({ challenge, fingerprint: key.fingerprint, userIds: key.userIds });
});
