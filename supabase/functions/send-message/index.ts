// Sends a message: checks the envelope, stores it, then emails the recipient when due (if
// email is configured; otherwise the inbox and its live unread count are the only notice).
// Database first: resending the same file after a failed email stores nothing and emails again.
import { serviceClient } from "../_glue/db.ts";
import { notifyRecipient, storeMessage, verifyMessage } from "../_domain/messages.ts";
import { emailTransport } from "../_glue/email.ts";
import { json, readStrings, serveAuthenticated, siteUrl } from "../_glue/serve.ts";

serveAuthenticated(async (req, { userId }) => {
  const { signed } = await readStrings(req, ["signed"]);
  const service = serviceClient();
  const message = await verifyMessage(service, userId, siteUrl(), signed);
  const notice = await storeMessage(service, userId, message);
  const sendEmail = emailTransport();
  if (notice && sendEmail) await notifyRecipient(service, notice, siteUrl(), sendEmail);
  return json({ id: message.envelope.id });
});
