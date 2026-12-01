// #/inbox: received messages.
import type { Database } from "../../../supabase/functions/_glue/db.types.ts";
import { fromRpc } from "../call.ts";
import { go } from "../route.ts";
import { currentKey, type Profile, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { ago, Handle, NeedsKey, summary, useCall } from "../ui.tsx";
import { useEffect, useState } from "preact/hooks";

type InboxMessage = Database["api"]["CompositeTypes"]["inbox_message"];

function Inbox({ api }: { api: Api }) {
  const { profile, reloadUnread, inboxVersion } = useSession();
  const version = inboxVersion.value;
  const [messages, setMessages] = useState<InboxMessage[] | null>(null);
  const { busy, run, error } = useCall();
  const reload = () =>
    run(async () => fromRpc(await api.rpc("inbox")), (rows) => {
      setMessages(rows);
      reloadUnread();
    });
  useEffect(() => {
    reload();
  }, [version]);
  if (!profile.value?.keys) return <p>Loading…</p>;
  if (!currentKey(profile.value.keys)) return <NeedsKey />;
  const setStatus = (sender: string, status: "accepted" | "ignored", then: () => void) =>
    run(
      async () => fromRpc(await api.rpc("set_sender_status", { username: sender, status })),
      then,
    );
  return (
    <>
      <h1>Inbox</h1>
      {error}
      {messages?.length === 0 && <p>No messages.</p>}
      <ul class="messages">
        {messages?.map((message) => {
          const sender = message.sender!;
          if (message.status === "accepted") {
            return (
              <li key={message.id} class={message.unread ? "unread" : ""}>
                <a href={`#/inbox/${message.id}`}>
                  <Handle username={sender} fingerprint={message.sender_fingerprint} />
                </a>
                <span>{ago(message.sent_at!)}</span>
              </li>
            );
          }
          return (
            <li key={message.id} class="new-sender">
              <p>
                <strong>New sender</strong> · {ago(message.sent_at!)}
              </p>
              <SenderSummary api={api} username={sender} />
              <div class="row">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setStatus(sender, "accepted", () => go(`#/inbox/${message.id}`))}
                >
                  Show message
                </button>
                <button
                  type="button"
                  class="secondary"
                  disabled={busy}
                  onClick={() => setStatus(sender, "ignored", reload)}
                >
                  Ignore
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// A new sender, judged by their profile: key age and GitHub proofs.
function SenderSummary({ api, username }: { api: Api; username: string }) {
  const [loaded, setLoaded] = useState<Profile | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(async () => fromRpc(await api.rpc("profile", { username })), setLoaded);
  }, [username]);
  if (error) return error;
  const key = currentKey(loaded?.keys);
  const github = (loaded?.proofs ?? []).filter((proof) => !proof.stale).map((proof) =>
    proof.github!
  );
  return (
    <div class="summary">
      <a href={`#/u/${username}`}>
        <Handle username={username} fingerprint={key?.fingerprint} />
      </a>
      {loaded && <span>{summary(key?.published_at, github)}</span>}
    </div>
  );
}

export { Inbox };
