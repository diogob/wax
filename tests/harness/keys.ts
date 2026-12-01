// Published keys for tests. publishGpgKey goes through the production code with a real gpg
// key; the SQL helpers below call the service functions directly with placeholder keys, for
// tests of the SQL side, which only stores and compares.
import { serviceClient } from "../../supabase/functions/_glue/db.ts";
import { type OwnKey, readOwnKey, storeKey } from "../../supabase/functions/_domain/keys.ts";
import { readKeyToPublish } from "../../supabase/functions/_domain/pgp.ts";
import { createTestUser } from "./clients.ts";
import { as, uniqueUsername } from "./db.ts";
import type { GpgKey } from "./gpg.ts";

async function publishGpgKey(
  gpgKey: GpgKey,
): Promise<{ userId: string; username: string; email: string; ownKey: OwnKey }> {
  const user = await createTestUser();
  const username = uniqueUsername();
  await user.client.rpc("claim_username", { name: username });
  const service = serviceClient();
  const key = await readKeyToPublish(gpgKey.publicKey);

  const { data, error } = await service.rpc("create_key_challenge", {
    user_id: user.id,
    fingerprint: key.fingerprint,
  });
  if (error) throw error;
  const [challenge] = data;
  await storeKey(service, user.id, key, {
    origin: "http://localhost",
    user: challenge!.username,
    fingerprint: key.fingerprint,
    nonce: challenge!.nonce,
    expires: challenge!.expires_at,
  });

  return {
    userId: user.id,
    username,
    email: user.email,
    ownKey: await readOwnKey(service, user.id, key.fingerprint),
  };
}

// Any text stands in for the armored key.
const placeholderKey =
  "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nAQI=\n-----END PGP PUBLIC KEY BLOCK-----\n";

function uniqueFingerprint(): string {
  return crypto.randomUUID().replaceAll("-", "").toUpperCase().padEnd(40, "0");
}

async function userWithName(username = uniqueUsername()) {
  const user = await createTestUser();
  await user.client.rpc("claim_username", { name: username });
  return { ...user, username };
}

async function createChallenge(userId: string, fingerprint: string): Promise<string> {
  const [row] = await as(
    { role: "service_role" },
    (tx) => tx`select nonce from service.create_key_challenge(${userId}, ${fingerprint})`,
  );
  return row!.nonce;
}

function publish(
  user: { id: string; username: string },
  nonce: string,
  fingerprint: string,
  replaces: string | null = null,
) {
  return as({ role: "service_role" }, async (tx) => {
    const [row] = await tx`
      select service.publish_key(
        ${user.id}, ${user.username}, ${nonce}, ${fingerprint}, ${placeholderKey}, ${replaces}
      ) as fingerprint`;
    return row!.fingerprint as string;
  });
}

async function publishFirstKey(user: { id: string; username: string }): Promise<string> {
  const fingerprint = uniqueFingerprint();
  await publish(user, await createChallenge(user.id, fingerprint), fingerprint);
  return fingerprint;
}

function revoke(user: { id: string }, fingerprint: string, revocation = "revocation") {
  return as({ role: "service_role" }, async (tx) => {
    const [row] = await tx`
      select service.revoke_key(${user.id}, ${fingerprint}, ${revocation}) as revocation`;
    return row!.revocation as string;
  });
}

// A proof as verify-proof stores it after checking the gist; any text stands in for the signature.
function addProof(
  user: { id: string; username: string },
  fingerprint: string,
  github = "octocat",
  gistId = "aa11",
) {
  return as({ role: "service_role" }, async (tx) => {
    const [row] = await tx`
      select service.add_github_proof(
        ${user.id}, ${user.username}, ${github}, ${fingerprint}, ${gistId}, 'signed'
      ) as id`;
    return row!.id as string;
  });
}

// A user with a username and a published (placeholder) key, ready to send and receive.
async function correspondent() {
  const user = await userWithName();
  return { ...user, fingerprint: await publishFirstKey(user) };
}

type Correspondent = Awaited<ReturnType<typeof correspondent>>;

// A message as send-message stores it after checking the envelope; any text stands in for it.
function storeMessage(
  sender: Correspondent,
  recipient: Correspondent,
  options: { id?: string; sent?: Date; signed?: string } = {},
) {
  const { id = crypto.randomUUID(), sent = new Date() } = options;
  const signed = options.signed ?? `signed ${id}`;
  return as({ role: "service_role" }, async (tx) => {
    const [row] = await tx`
      select * from service.store_message(
        ${sender.id}, ${sender.username}, ${recipient.username}, ${id}, ${sent},
        ${sender.fingerprint}, ${recipient.fingerprint}, ${signed}
      )`;
    return { id, notify: row?.notify as boolean | undefined, email: row?.email as string | null };
  });
}

async function setSenderStatus(
  recipient: Correspondent,
  sender: Correspondent,
  status: "new" | "accepted" | "ignored",
) {
  const { error } = await recipient.client.rpc("set_sender_status", {
    username: sender.username,
    status,
  });
  if (error) throw error;
}

export {
  addProof,
  correspondent,
  createChallenge,
  placeholderKey,
  publish,
  publishFirstKey,
  publishGpgKey,
  revoke,
  setSenderStatus,
  storeMessage,
  uniqueFingerprint,
  userWithName,
};
export type { Correspondent };
