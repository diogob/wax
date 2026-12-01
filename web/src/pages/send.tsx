// #/send/:user: send a message.
import { callFunction, fromRpc } from "../call.ts";
import { go } from "../route.ts";
import { currentKey, type Profile, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { CopyBox, FileBox, Handle, KeyFileLink, NeedsKey, summary, useCall } from "../ui.tsx";
import { useEffect, useState } from "preact/hooks";

type MessageTemplate = { command: string; file: string };

// One page: download their key, run one command, drop the output file (docs/ui.md "Send").
function Send({ api, name }: { api: Api; name: string }) {
  const { profile, username } = useSession();
  const [recipient, setRecipient] = useState<Profile | null>(null);
  const [template, setTemplate] = useState<MessageTemplate | null>(null);
  const load = useCall();
  const send = useCall();
  useEffect(() => {
    load.run(async () => fromRpc(await api.rpc("profile", { username: name })), setRecipient);
    load.run(
      () => callFunction<MessageTemplate>(api, "message-template", { to: name }),
      setTemplate,
    );
  }, [name]);
  if (!profile.value?.keys) return <p>Loading…</p>;
  if (!currentKey(profile.value.keys)) return <NeedsKey />;
  if (name === username.value) return <p>You can't message yourself.</p>;
  if (load.error) return load.error;
  if (!recipient || !template) return <p>Loading…</p>;
  const key = currentKey(recipient.keys);
  if (!key) return <p>@{name} has no published key.</p>;
  const github = (recipient.proofs ?? []).filter((proof) => !proof.stale).map((proof) =>
    proof.github!
  );
  return (
    <>
      <h1>
        Message <Handle username={name} fingerprint={key.fingerprint} />
      </h1>
      <p class="meta">{summary(key.published_at, github)}</p>
      <ol>
        <li>
          <KeyFileLink api={api} username={name} fingerprint={key.fingerprint!} />
        </li>
        <li>
          In the directory you saved it to, run this, type your message, then press Ctrl-D:
          <CopyBox
            text={template.command}
            hint={`gpg asks for your passphrase, then writes ${template.file}. The command works for 10 minutes; reload the page for a new one.`}
          />
        </li>
        <li>
          Send it:
          {send.error}
          <FileBox
            file={template.file}
            submit="Send"
            busy={send.busy}
            onSubmit={(signed) => {
              send.run(
                () => callFunction(api, "send-message", { signed }),
                () => go("#/outbox"),
              );
            }}
          />
        </li>
      </ol>
      <p class="hint">
        If @{name}{" "}
        hasn't accepted you yet, they see your profile first, and you can't send another message
        until they've looked at this one.
      </p>
    </>
  );
}

export { Send };
