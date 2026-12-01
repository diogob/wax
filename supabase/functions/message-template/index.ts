// The command that writes a message to `to`, with Id and Sent filled in, and the file it writes.
import { serviceClient } from "../_glue/db.ts";
import { messageCommand, messageFileName, readCorrespondents } from "../_domain/messages.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { to } = await readStrings(req, ["to"]);
  const correspondents = await readCorrespondents(serviceClient(), userId, to);
  const id = crypto.randomUUID();
  return json({
    command: messageCommand(correspondents, siteUrl(), id),
    file: messageFileName(correspondents.recipient, id),
  });
});
