// Adds a GitHub proof: fetches the gist, checks it, stores it. Database only (no files), so a
// retry simply verifies again and stores a newer row, which becomes the proof.
import { serviceClient } from "../_glue/db.ts";
import { parseGistUrl, readSigner, storeProof, verifyGistProof } from "../_domain/proofs.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { gistUrl } = await readStrings(req, ["gistUrl"]);
  const gistId = parseGistUrl(gistUrl);
  const service = serviceClient();
  const signer = await readSigner(service, userId);
  const proof = await verifyGistProof(signer, siteUrl(), gistId);
  return json({ id: await storeProof(service, userId, proof) });
});
