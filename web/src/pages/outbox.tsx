// #/outbox: sent messages.
import type { Database } from "../../../supabase/functions/_glue/db.types.ts";
import { fromRpc } from "../call.ts";
import { currentKey, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { ago, Handle, NeedsKey, useCall } from "../ui.tsx";
import { useEffect, useState } from "preact/hooks";

type OutboxMessage = Database["api"]["CompositeTypes"]["outbox_message"];

function Outbox({ api }: { api: Api }) {
  const { profile } = useSession();
  const [messages, setMessages] = useState<OutboxMessage[] | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(async () => fromRpc(await api.rpc("outbox")), setMessages);
  }, []);
  if (!profile.value?.keys) return <p>Loading…</p>;
  // Sent messages stay readable after a revoke, with the old key.
  return (
    <>
      <h1>Outbox</h1>
      {!currentKey(profile.value.keys) && <NeedsKey />}
      {error}
      {messages?.length === 0 && <p>Nothing sent yet.</p>}
      <ul class="messages">
        {messages?.map((message) => (
          <li key={message.id}>
            <a href={`#/outbox/${message.id}`}>
              To{" "}
              <Handle username={message.recipient!} fingerprint={message.recipient_fingerprint} />
            </a>
            <span>{ago(message.sent_at!)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export { Outbox };
