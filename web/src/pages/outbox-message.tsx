// #/outbox/:id: one sent message.
import type { Api } from "../supabase.ts";
import { ago, CopyBox, DownloadLink, Handle, useMessage } from "../ui.tsx";

// A sent message: download it and decrypt it with gpg (it is encrypted to the sender too).
function OutboxMessage({ api, id }: { api: Api; id: string }) {
  const { message, error, back, encrypted } = useMessage(api, id, "outbox");
  if (error) return <>{back}{error}</>;
  if (!message) return <p>Loading…</p>;
  const file = `wax-sent-to-${message.recipient}-${id}.asc`;
  return (
    <>
      {back}
      <h1>
        To <Handle username={message.recipient!} fingerprint={message.recipient_fingerprint} />
      </h1>
      <p>Sent {ago(message.sent_at!)}.</p>
      <ol>
        <li>
          <DownloadLink file={file} text={encrypted} />
        </li>
        <li>
          Decrypt it, in the directory you saved it to:
          <CopyBox
            text={`gpg --decrypt ${file}`}
            hint="Messages are encrypted to you too, so you can read what you sent."
          />
        </li>
      </ol>
    </>
  );
}

export { OutboxMessage };
