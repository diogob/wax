// The command that writes a message to `to`, with Id and Sent filled in.
import { serviceClient } from "../_glue/db.ts";
import { messageCommand, readCorrespondents } from "../_domain/messages.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { to } = await readStrings(req, ["to"]);
  const correspondents = await readCorrespondents(serviceClient(), userId, to);
  return json({ command: messageCommand(correspondents, siteUrl()) });
});
