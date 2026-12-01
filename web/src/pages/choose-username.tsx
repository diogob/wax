// A signed-in user without a username is always sent here.
import { fromRpc } from "../call.ts";
import { go } from "../route.ts";
import { useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { Steps, useCall } from "../ui.tsx";
import { useState } from "preact/hooks";

// A signed-in user without a username is always sent here.
function ChooseUsername({ api }: { api: Api }) {
  const { username, reloadProfile } = useSession();
  const [name, setName] = useState("");
  const { busy, run, error } = useCall();
  return (
    <>
      <Steps current={0} names={["Username", "Public key", "Sign challenge"]} />
      <h1>Choose a username</h1>
      <p>2–32 of a-z, 0-9, _ and -, starting with a letter or digit. It can't be changed later.</p>
      <input value={name} onInput={(event) => setName(event.currentTarget.value)} />
      {error}
      <button
        type="button"
        disabled={!name || busy}
        onClick={() =>
          run(
            async () => fromRpc(await api.rpc("claim_username", { name })),
            (claimed) => {
              username.value = claimed;
              reloadProfile();
              go("#/me");
            },
          )}
      >
        Claim
      </button>
    </>
  );
}

export { ChooseUsername };
