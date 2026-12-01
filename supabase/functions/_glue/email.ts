// Email delivery over HTTP. With RESEND_API_KEY set, through Resend; otherwise through the
// local stack's Mailpit (WAX_MAILPIT_URL, e.g. http://host.docker.internal:54324).
// WAX_EMAIL_FROM is the sender address.
type Email = { to: string; subject: string; text: string };

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
  await response.body?.cancel();
}

function sendEmail(email: Email): Promise<void> {
  const from = requireEnv("WAX_EMAIL_FROM");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  if (resendKey) {
    return post("https://api.resend.com/emails", { authorization: `Bearer ${resendKey}` }, {
      from,
      to: [email.to],
      subject: email.subject,
      text: email.text,
    });
  }
  return post(`${requireEnv("WAX_MAILPIT_URL")}/api/v1/send`, {}, {
    From: { Email: from },
    To: [{ Email: email.to }],
    Subject: email.subject,
    Text: email.text,
  });
}

export { sendEmail };
