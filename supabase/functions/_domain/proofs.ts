// GitHub proofs: the statement a user signs and posts as a public gist, checking that gist,
// and storing the result. Rules: docs/statements.md "## GitHub proof", docs/contracts.md.
// Crypto lives in pgp.ts; Edge Functions use this module.
import type { ServiceClient } from "../_glue/db.ts";
import { fromRpc, WaxError } from "./errors.ts";
import { verifyClearsigned } from "./pgp.ts";
import { buildGithubProof, type GithubProof, parseGithubProof } from "./statements.ts";

// Only readSigner makes a Signer and only verifyGistProof makes a VerifiedProof: they are
// branded with symbols that are not exported.
const signs: unique symbol = Symbol("signs");
const verified: unique symbol = Symbol("verified");

type SignerRow = Awaited<ReturnType<typeof signerRow>>;

/** The caller's username and current key: what their statements carry and are checked against. */
type Signer = Pick<NonNullable<SignerRow>, "username" | "fingerprint" | "public_key"> & {
  readonly [signs]: true;
};

/** A proof whose gist was checked: owned by `github`, signed by the signer's current key. */
type VerifiedProof = {
  readonly statement: GithubProof;
  readonly gistId: string;
  readonly signed: string;
  readonly [verified]: true;
};

/** What Wax reads of a gist: its owner's login (null for anonymous gists) and file contents. */
type Gist = { owner: string | null; files: string[] };
type FetchGist = (gistId: string) => Promise<Gist>;

const MAX_SIGNED_BYTES = 8192;
const SIGNED_BLOCK =
  /-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*?-----END PGP SIGNATURE-----(?:\r?\n)?/g;

async function signerRow(service: ServiceClient, userId: string) {
  const { data, error } = await service.rpc("signer", { user_id: userId });
  if (error) throw fromRpc(error);
  return data[0];
}

/** Fails with bad_request when the user has no username or no current key. */
async function readSigner(service: ServiceClient, userId: string): Promise<Signer> {
  const row = await signerRow(service, userId);
  if (!row) throw new WaxError("bad_request", "publish a key before adding a GitHub proof");
  return {
    username: row.username,
    fingerprint: row.fingerprint,
    public_key: row.public_key,
    [signs]: true,
  };
}

/** The statement to sign for `github`; `github` is checked here (bad_request if invalid). */
function proofStatement(signer: Signer, origin: string, github: string, now = new Date()): string {
  return buildGithubProof({
    origin,
    user: signer.username,
    github,
    fingerprint: signer.fingerprint,
    created: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  });
}

/** Accepts https://gist.github.com/<user>/<id>, https://gist.github.com/<id>, or the bare id. */
function parseGistUrl(text: string): string {
  const match = text.trim().match(
    /^(?:https:\/\/gist\.github\.com\/(?:[A-Za-z0-9-]+\/)?)?([0-9a-f]{1,64})\/?(?:#.*)?$/,
  );
  if (!match) throw new WaxError("bad_request", "not a gist link (https://gist.github.com/…)");
  return match[1]!;
}

/** Fetches a public gist from the GitHub API. */
async function fetchGithubGist(gistId: string): Promise<Gist> {
  let response: Response;
  try {
    response = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "wax" },
    });
  } catch (err) {
    console.error(err);
    throw new WaxError("unavailable", "couldn't reach GitHub; retry");
  }
  if (response.status === 404) throw new WaxError("bad_request", "no public gist with that link");
  if (!response.ok) {
    console.error(response.status, await response.text());
    throw new WaxError("unavailable", "GitHub didn't answer; retry");
  }
  const body = await response.json() as {
    owner?: { login?: string } | null;
    files?: Record<string, { content?: string }>;
  };
  return {
    owner: body.owner?.login ?? null,
    files: Object.values(body.files ?? {}).map((file) => file.content ?? ""),
  };
}

/** Fetches the gist and checks it (docs/statements.md "## GitHub proof"). */
async function verifyGistProof(
  signer: Signer,
  origin: string,
  gistId: string,
  fetchGist: FetchGist = fetchGithubGist,
): Promise<VerifiedProof> {
  const gist = await fetchGist(gistId);
  const blocks = gist.files.flatMap((content) => content.match(SIGNED_BLOCK) ?? []);
  if (blocks.length !== 1) {
    throw new WaxError("bad_request", "the gist must contain exactly one clearsigned proof");
  }
  const signed = blocks[0]!;
  if (new TextEncoder().encode(signed).length > MAX_SIGNED_BYTES) {
    throw new WaxError("bad_request", "the proof is larger than 8 KB");
  }
  const statement = parseGithubProof(await verifyClearsigned(signed, [signer.public_key]));
  if (statement.origin !== origin) {
    throw new WaxError("bad_request", "the statement is for another site");
  }
  if (statement.user !== signer.username) {
    throw new WaxError("bad_request", "the statement is for another Wax user");
  }
  if (statement.fingerprint !== signer.fingerprint) {
    throw new WaxError("bad_request", "the statement is for another key");
  }
  if (gist.owner?.toLowerCase() !== statement.github.toLowerCase()) {
    throw new WaxError("bad_request", `the gist must be posted by @${statement.github}`);
  }
  return { statement, gistId, signed, [verified]: true };
}

/** Stores a verified proof; returns its id. Resending adds a newer row, which replaces it. */
async function storeProof(
  service: ServiceClient,
  userId: string,
  proof: VerifiedProof,
): Promise<string> {
  const { data, error } = await service.rpc("add_github_proof", {
    user_id: userId,
    username: proof.statement.user,
    github: proof.statement.github,
    fingerprint: proof.statement.fingerprint,
    gist_id: proof.gistId,
    signed: proof.signed,
  });
  if (error) throw fromRpc(error);
  return data;
}

export { parseGistUrl, proofStatement, readSigner, storeProof, verifyGistProof };
export type { FetchGist, Gist, Signer, VerifiedProof };
