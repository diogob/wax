// #/settings/revoke: revoke a key.
import { callFunction } from "../call.ts";
import { go } from "../route.ts";
import { useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { CopyBox, FileBox, Notice, short, useCall } from "../ui.tsx";
import { useState } from "preact/hooks";

// Any key that isn't revoked yet: the current one, or one it replaced.
function RevokeKey({ api }: { api: Api }) {
  const { profile, reloadProfile } = useSession();
  const keys = profile.value?.keys?.filter((record) => !record.revoked_at);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const { busy, run, error } = useCall();
  if (!keys) return <p>Loading…</p>;
  if (keys.length === 0) return <p>All your keys are revoked.</p>;
  const fingerprint = picked ?? keys[0]!.fingerprint!;
  const file = `wax-revocation-${fingerprint}.asc`;
  return (
    <>
      <h1>Revoke a key</h1>
      <Notice>
        Use this if a private key is lost or compromised. Its key file will show it as revoked. If
        it's your current key, you can't send or receive messages until you publish a new one.
      </Notice>
      {keys.length > 1 && keys.map((record) => (
        <label class="choice">
          <input
            type="radio"
            name="key"
            checked={record.fingerprint === fingerprint}
            onChange={() => setPicked(record.fingerprint!)}
          />{" "}
          <code>{short(record.fingerprint!)}</code>{" "}
          {record.replaced_by ? "(replaced)" : "(current)"}
        </label>
      ))}
      <CopyBox
        text={`gpg --armor --output ${file} --gen-revoke ${fingerprint}`}
        hint={`gpg asks for a reason and your passphrase, then writes ${file}. Or use the certificate gpg made with the key: ~/.gnupg/openpgp-revocs.d/${fingerprint}.rev`}
      />
      {error}
      <FileBox
        key={fingerprint}
        file={file}
        submit="Revoke key"
        busy={busy}
        onSubmit={(revocation) => {
          run(
            () => callFunction(api, "revoke-key", { fingerprint, revocation }),
            async () => {
              await reloadProfile();
              go("#/settings");
            },
          );
        }}
      />
    </>
  );
}

export { RevokeKey };
