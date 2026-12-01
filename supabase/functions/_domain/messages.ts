// Messages: the command a sender runs, checking the envelope they send, storing it, and the
// new-message email. Rules: docs/statements.md "## Message", docs/contracts.md "## Sender status".
// Crypto lives in pgp.ts; Edge Functions use this module.
import type { ServiceClient } from "../_glue/db.ts";
import { fromRpc, WaxError } from "./errors.ts";
import { checkEncryptedTo, readClearsignedText, verifyClearsigned } from "./pgp.ts";
import { buildMessageHeader, type MessageEnvelope, parseMessage } from "./statements.ts";

// Only readCorrespondents makes Correspondents and only verifyMessage makes a VerifiedMessage:
// they are branded with symbols that are not exported.
const looked: unique symbol = Symbol("looked");
const verified: unique symbol = Symbol("verified");

type CorrespondentsRow = NonNullable<Awaited<ReturnType<typeof correspondentsRow>>>;

/** The caller and a recipient, both with a current key. */
type Correspondents = CorrespondentsRow & { readonly [looked]: true };

/** An envelope signed by the caller's current key, encrypted to both current keys. */
type VerifiedMessage = {
  readonly envelope: MessageEnvelope;
  readonly correspondents: Correspondents;
  readonly signed: string;
  readonly [verified]: true;
};

/** Where the new-message email goes; null when none is due. */
type Notice = { id: string; sender: string; email: string } | null;

/** Delivers one plain-text email (the transport is the handler's: _glue/email.ts). */
type SendEmail = (email: { to: string; subject: string; text: string }) => Promise<void>;

const MAX_SIGNED_BYTES = 12 * 1024;

async function correspondentsRow(service: ServiceClient, senderId: string, recipient: string) {
  const { data, error } = await service.rpc("correspondents", { sender_id: senderId, recipient });
  if (error) throw fromRpc(error);
  return data[0];
}

/** Fails with bad_request unless both the caller and `recipient` have a current key. */
async function readCorrespondents(
  service: ServiceClient,
  senderId: string,
  recipient: string,
): Promise<Correspondents> {
  const row = await correspondentsRow(service, senderId, recipient);
  if (!row) {
    throw new WaxError(
      "bad_request",
      `can't message @${recipient}: you both need a published key (and they can't be you)`,
    );
  }
  return { ...row, [looked]: true };
}

function keyFileName(username: string, fingerprint: string): string {
  return `wax-key-${username}-${fingerprint}.asc`;
}

/** The file messageCommand writes, which the sender uploads. */
function messageFileName(recipient: string, id: string): string {
  return `wax-to-${recipient}-${id}.asc`;
}

/**
 * The shell command that writes the envelope (docs/ui.md "Send"): run it next to the
 * recipient's downloaded key file, type the message, end with Ctrl-D, then upload the output.
 */
function messageCommand(
  correspondents: Correspondents,
  origin: string,
  id: string,
  now = new Date(),
): string {
  const { sender, sender_fingerprint, recipient, recipient_fingerprint } = correspondents;
  const header = buildMessageHeader({
    origin,
    from: sender,
    to: recipient,
    id,
    sent: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  });
  return [
    `{ printf '%s\\n\\n' '${header}'; gpg --sign --encrypt --armor -u ${sender_fingerprint}`,
    ` -r ${sender_fingerprint} -f ${keyFileName(recipient, recipient_fingerprint)}; }`,
    ` | gpg --clearsign -u ${sender_fingerprint} > ${messageFileName(recipient, id)}`,
  ].join("");
}

/** Checks an uploaded envelope (docs/statements.md "## Message"); Sent is checked when stored. */
async function verifyMessage(
  service: ServiceClient,
  senderId: string,
  origin: string,
  signed: string,
): Promise<VerifiedMessage> {
  if (new TextEncoder().encode(signed).length > MAX_SIGNED_BYTES) {
    throw new WaxError("bad_request", "the message is larger than 12 KB");
  }
  // Unverified, only to learn the recipient; everything is checked below.
  const { to } = parseMessage(await readClearsignedText(signed));
  const correspondents = await readCorrespondents(service, senderId, to);
  const envelope = parseMessage(
    await verifyClearsigned(signed, [correspondents.sender_public_key]),
  );
  if (envelope.origin !== origin) {
    throw new WaxError("bad_request", "the message is for another site");
  }
  if (envelope.from !== correspondents.sender) {
    throw new WaxError("bad_request", "From is not your username");
  }
  await checkEncryptedTo(envelope.body, [
    correspondents.recipient_public_key,
    correspondents.sender_public_key,
  ]);
  return { envelope, correspondents, signed, [verified]: true };
}

/** Stores a verified message and says whom to email. Resending the same file is harmless. */
async function storeMessage(
  service: ServiceClient,
  senderId: string,
  message: VerifiedMessage,
): Promise<Notice> {
  const { envelope, correspondents } = message;
  const { data, error } = await service.rpc("store_message", {
    sender_id: senderId,
    username: envelope.from,
    recipient: envelope.to,
    id: envelope.id,
    sent: envelope.sent,
    sender_fingerprint: correspondents.sender_fingerprint,
    recipient_fingerprint: correspondents.recipient_fingerprint,
    signed: message.signed,
  });
  if (error) throw fromRpc(error);
  const [row] = data;
  // email is null when nothing was stored (a dropped message from an ignored sender).
  return row?.notify && row.email
    ? { id: envelope.id, sender: envelope.from, email: row.email }
    : null;
}

/** Sends the new-message email, then records it. A failed send is `unavailable` (retry). */
async function notifyRecipient(
  service: ServiceClient,
  notice: NonNullable<Notice>,
  origin: string,
  sendEmail: SendEmail,
): Promise<void> {
  try {
    await sendEmail({
      to: notice.email,
      subject: `New Wax message from @${notice.sender}`,
      text: `@${notice.sender} sent you a message on Wax.\n\nOpen your inbox: ${origin}/#/inbox\n`,
    });
  } catch (err) {
    console.error(err);
    throw new WaxError("unavailable", "the message is stored but the email failed; retry");
  }
  const { error } = await service.rpc("message_notified", { id: notice.id });
  if (error) throw fromRpc(error);
}

export {
  keyFileName,
  messageCommand,
  messageFileName,
  notifyRecipient,
  readCorrespondents,
  storeMessage,
  verifyMessage,
};
export type { Correspondents, Notice, SendEmail, VerifiedMessage };
