// The GitHub proof statement for the caller to sign and post as a gist.
import { serviceClient } from "../_glue/db.ts";
import { proofStatement, readSigner } from "../_domain/proofs.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { github } = await readStrings(req, ["github"]);
  const signer = await readSigner(serviceClient(), userId);
  return json({ statement: proofStatement(signer, siteUrl(), github) });
});
