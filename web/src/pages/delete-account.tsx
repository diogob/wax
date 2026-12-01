// #/settings/delete: erase the account.
import { callFunction } from "../call.ts";
import { signOut, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { Notice, useCall } from "../ui.tsx";
import { useState } from "preact/hooks";

// Erases the account (docs/contracts.md "## Accounts"), then signs out.
function DeleteAccount({ api }: { api: Api }) {
  const { username } = useSession();
  const [typed, setTyped] = useState("");
  const { busy, run, error } = useCall();
  const name = username.value;
  if (!name) return <p>Loading…</p>;
  return (
    <>
      <h1>Delete your account</h1>
      <Notice>
        Erases your profile, keys, GitHub proofs, sender statuses, your email, and every message you
        sent or received (your correspondents lose their copies too). Revoked key files stay, to
        warn anyone importing them. @{name} can never be claimed again. This can't be undone.
      </Notice>
      <label>
        Type your username to confirm
        <input value={typed} onInput={(event) => setTyped(event.currentTarget.value)} />
      </label>
      {error}
      <div class="row">
        <button
          type="button"
          class="danger"
          disabled={typed !== name || busy}
          onClick={() =>
            run(
              () => callFunction(api, "delete-account", { username: typed }),
              // The auth user is gone; signing out clears the session in this browser.
              () => signOut(api),
            )}
        >
          {busy ? "Deleting…" : "Delete account"}
        </button>
      </div>
    </>
  );
}

export { DeleteAccount };
