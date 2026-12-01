// #/inbox/:id: one received message.
import { fromRpc } from "../call.ts";
import { useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import {
  ago,
  CopyBox,
  DownloadLink,
  Handle,
  KeyFileLink,
  keyFileName,
  short,
  useMessage,
} from "../ui.tsx";

// A received message: download it and the sender's key, then import and decrypt with gpg.
// Opening it marks it read.
function InboxMessage({ api, id }: { api: Api; id: string }) {
  const { reloadUnread } = useSession();
  const { message, error, back, encrypted } = useMessage(api, id, "inbox", async () => {
    // A failure only leaves it counted as unread.
    const marked = fromRpc(await api.rpc("mark_read", { id }));
    if (marked.failure) return console.error(marked.failure);
    reloadUnread();
  });
  if (error) return <>{back}{error}</>;
  if (!message) return <p>Loading…</p>;
  const sender = message.sender!;
  const fingerprint = message.sender_fingerprint!;
  const file = `wax-from-${sender}-${id}.asc`;
  const keyFile = keyFileName(sender, fingerprint);
  // The inner signature can only be checked with the sender's key in the keyring; importing a
  // key that is already there is harmless.
  return (
    <>
      {back}
      <h1>
        From <Handle username={sender} fingerprint={fingerprint} />
      </h1>
      <p>
        Sent {ago(message.sent_at!)}, signed with key <code>{short(fingerprint)}</code>.
      </p>
      <ol>
        <li>
          <DownloadLink file={file} text={encrypted} />
        </li>
        <li>
          <KeyFileLink api={api} username={sender} fingerprint={fingerprint} />{" "}
          (to check @{sender}'s signature)
        </li>
        <li>
          In the directory you saved them to, import the key and decrypt:
          <CopyBox
            text={`gpg --import ${keyFile} && gpg --decrypt ${file}`}
            hint={`Look for "Good signature" with fingerprint ${short(fingerprint)}.`}
          />
        </li>
      </ol>
    </>
  );
}

export { InboxMessage };
