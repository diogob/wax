// Email delivery over HTTP, if configured: through Resend with RESEND_API_KEY, or through the
// local stack's Mailpit with WAX_MAILPIT_URL (e.g. http://host.docker.internal:54324). Either
// needs WAX_EMAIL_FROM, the sender address. With neither, there is no email.
import type { SendEmail } from "../_domain/messages.ts";

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
  await response.body?.cancel();
}

/** The configured transport, or null when email isn't set up. */
function emailTransport(): SendEmail | null {
  const from = Deno.env.get("WAX_EMAIL_FROM");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const mailpit = Deno.env.get("WAX_MAILPIT_URL");
  if (!from || (!resendKey && !mailpit)) return null;
  if (resendKey) {
    return (email) =>
      post("https://api.resend.com/emails", { authorization: `Bearer ${resendKey}` }, {
        from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
      });
  }
  return (email) =>
    post(`${mailpit}/api/v1/send`, {}, {
      From: { Email: from },
      To: [{ Email: email.to }],
      Subject: email.subject,
      Text: email.text,
    });
}

export { emailTransport };
