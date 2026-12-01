// #/settings: key, ignored senders, seal colours, account.
import type { Database } from "../../../supabase/functions/_glue/db.types.ts";
import { fromRpc } from "../call.ts";
import { go } from "../route.ts";
import { currentKey, signOut, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { ago, CopyBox, FileBox, Handle, short, useCall, useUi } from "../ui.tsx";
import { parseValidity, saveValidity } from "../validity.ts";
import { useEffect, useState } from "preact/hooks";

type IgnoredSender = Database["api"]["CompositeTypes"]["ignored_sender"];

// Un-ignore sets the sender back to `new`: their next message knocks again.
function IgnoredSenders({ api }: { api: Api }) {
  const [senders, setSenders] = useState<IgnoredSender[] | null>(null);
  const { busy, run, error } = useCall();
  const reload = () => run(async () => fromRpc(await api.rpc("ignored_senders")), setSenders);
  useEffect(() => {
    reload();
  }, []);
  return (
    <>
      <h2>Ignored senders</h2>
      {error}
      {senders?.length === 0 && <p>None.</p>}
      <ul>
        {senders?.map((sender) => (
          <li key={sender.username}>
            <Handle username={sender.username!} /> ignored {ago(sender.ignored_at!)}{" "}
            <button
              type="button"
              class="secondary"
              disabled={busy}
              onClick={() =>
                run(
                  async () =>
                    fromRpc(
                      await api.rpc("set_sender_status", {
                        username: sender.username!,
                        status: "new",
                      }),
                    ),
                  reload,
                )}
            >
              Un-ignore
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Settings({ api }: { api: Api }) {
  const { account, profile } = useSession();
  const keys = profile.value?.keys;
  if (!keys) return <p>Loading…</p>;
  const key = currentKey(keys);
  return (
    <>
      <h1>Settings</h1>
      <h2>Key</h2>
      {key
        ? (
          <p>
            <code class="fingerprint">{short(key.fingerprint!)}</code>
          </p>
        )
        : (
          <p>
            No key. <a href="#/me">Publish one</a>.
          </p>
        )}
      <div class="row">
        {key && <button type="button" onClick={() => go("#/settings/replace")}>Replace key</button>}
        {keys.some((record) => !record.revoked_at) && (
          <button
            type="button"
            class="danger"
            onClick={() => go("#/settings/revoke")}
          >
            Revoke a key
          </button>
        )}
      </div>
      <IgnoredSenders api={api} />
      <SealColours />
      <h2>Account</h2>
      <p>{account.value?.email}</p>
      <div class="row">
        <button type="button" class="secondary" onClick={() => signOut(api)}>Sign out</button>
        <button type="button" class="danger" onClick={() => go("#/settings/delete")}>
          Delete account
        </button>
      </div>
    </>
  );
}

// Seal colours come from the key validity in the user's own gpg, imported here and kept in this
// browser (web/src/validity.ts).
function SealColours() {
  const { validity } = useUi();
  const file = "wax-key-validity.txt";
  const count = Object.keys(validity.value).length;
  const [imported, setImported] = useState(false);
  return (
    <>
      <h2>Seal colours</h2>
      <p>
        A seal's colour shows how valid your gpg considers that user's current key: red unknown,
        orange marginal, green full, blue ultimate (your own keys). Sign a key you've checked with
        {" "}
        <code>gpg --lsign-key</code>{" "}
        to make it full. The list stays in this browser; Wax never sees it.
      </p>
      <CopyBox
        text={`gpg --list-keys --with-colons > ${file}`}
        hint={`Run it again and re-import after you sign or trust keys.`}
      />
      <FileBox
        key={count}
        file={file}
        armored={false}
        submit="Import"
        onSubmit={(text) => {
          const levels = parseValidity(text);
          if (!levels) return "That doesn't look like gpg --list-keys --with-colons output.";
          saveValidity(levels);
          validity.value = levels;
          setImported(true);
        }}
      />
      {imported && <p>Imported: {count} keys above unknown.</p>}
      {count > 0 && (
        <div class="row">
          <button
            type="button"
            class="secondary"
            onClick={() => {
              saveValidity({});
              validity.value = {};
              setImported(false);
            }}
          >
            Forget imported colours
          </button>
        </div>
      )}
    </>
  );
}

export { Settings };
