// #/login: email form (magic link).
import { signIn, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { useCall } from "../ui.tsx";
import { useState } from "preact/hooks";

function Login({ api }: { api: Api }) {
  const { account } = useSession();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const { busy, run, error } = useCall();
  if (account.value) return <p>You're signed in.</p>;
  if (sent) {
    return (
      <>
        <h1>Check your email</h1>
        <p>We sent a sign-in link to {email}. Open it in this browser.</p>
      </>
    );
  }
  return (
    <>
      <h1>Sign in</h1>
      <p>No password. We email you a link.</p>
      <input
        type="email"
        placeholder="you@example.com"
        value={email}
        onInput={(event) => setEmail(event.currentTarget.value)}
      />
      {error}
      <button
        type="button"
        disabled={!email.includes("@") || busy}
        onClick={() => run(() => signIn(api, email), () => setSent(true))}
      >
        Send link
      </button>
    </>
  );
}

export { Login };
