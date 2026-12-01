// Sends a message: checks the envelope, stores it, then emails the recipient when due.
// Database first: resending the same file after a failed email stores nothing and emails again.
import { serviceClient } from "../_glue/db.ts";
import { notifyRecipient, storeMessage, verifyMessage } from "../_domain/messages.ts";
import { sendEmail } from "../_glue/email.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { signed } = await readStrings(req, ["signed"]);
  const service = serviceClient();
  const message = await verifyMessage(service, userId, siteUrl(), signed);
  const notice = await storeMessage(service, userId, message);
  if (notice) await notifyRecipient(service, notice, siteUrl(), sendEmail);
  return json({ id: message.envelope.id });
});
