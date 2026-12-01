// The app. Pages and flows: docs/ui.md; calls: docs/contracts.md.
import { type Signal, signal } from "@preact/signals";
import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import type { Database } from "../../supabase/functions/_glue/db.types.ts";
import { callFunction, type Failure, fromRpc, type Result } from "./call.ts";
import { innerMessage } from "./message.ts";
import { currentRoute, followRoute, go } from "./route.ts";
import {
  type Account,
  currentKey,
  followAuth,
  loadProfile,
  loadUsername,
  type Profile,
  type ProfileKey,
  type ProfileProof,
  signIn,
  signOut,
} from "./session.ts";
import type { Api } from "./supabase.ts";
import { loadValidity, parseValidity, saveValidity } from "./validity.ts";
import {
  ago,
  clearsignCommand,
  CopyBox,
  DownloadLink,
  ErrorNotice,
  FileBox,
  Handle,
  NavBar,
  Notice,
  short,
  Steps,
  UiContext,
  type UiState,
  useUi,
} from "./ui.tsx";

// The signed-in user, created by App and read by pages with useSession(). Undefined while
// loading; username is null until the user claims one.
type Session = {
  account: Signal<Account | null | undefined>;
  username: Signal<string | null | undefined>;
  profile: Signal<Profile | undefined>;
  // Unread inbox messages (the nav shows them); undefined until loaded.
  unread: Signal<number | undefined>;
  // Reloads the signed-in user's profile (after publishing or revoking a key).
  reloadProfile: () => Promise<void>;
  // Reloads the unread count (after opening a message or changing a sender's status).
  reloadUnread: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside <SessionContext.Provider>");
  return session;
}

function createSession(api: Api): Session {
  const account = signal<Account | null | undefined>(undefined);
  const username = signal<string | null | undefined>(undefined);
  const profile = signal<Profile | undefined>(undefined);
  const unread = signal<number | undefined>(undefined);
  const reloadProfile = async () => {
    if (!username.peek()) return;
    const result = await loadProfile(api, username.peek()!);
    if (result.failure) return console.error(result.failure);
    profile.value = result.data;
  };
  const reloadUnread = async () => {
    if (!username.peek()) return;
    const result = fromRpc(await api.rpc("unread_count"));
    if (result.failure) return console.error(result.failure);
    unread.value = result.data;
  };
  return { account, username, profile, unread, reloadProfile, reloadUnread };
}

// A new account (or signing out): forget the previous user's data, then load the new one's.
async function switchAccount(api: Api, session: Session, next: Account | null) {
  session.account.value = next;
  session.username.value = next ? undefined : null;
  session.profile.value = undefined;
  session.unread.value = undefined;
  if (!next) return;
  const result = await loadUsername(api);
  if (result.failure) return console.error(result.failure);
  session.username.value = result.data ?? null;
  await Promise.all([session.reloadProfile(), session.reloadUnread()]);
}

type KeyChallenge = { challenge: string; fingerprint: string; userIds: string[] };

// One request at a time: `busy` while it runs; on failure, the error and a retry that sends
// the same request again.
function useCall() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ failure: Failure; retry: () => void } | null>(null);
  const run = async <T,>(request: () => Promise<Result<T>>, onData: (data: T) => void) => {
    setBusy(true);
    setFailed(null);
    const result = await request();
    setBusy(false);
    if (result.failure) {
      return setFailed({ failure: result.failure, retry: () => run(request, onData) });
    }
    onData(result.data);
  };
  const error = failed && <ErrorNotice failure={failed.failure} onRetry={failed.retry} />;
  return { busy, run, error };
}

// Public Storage object per key (docs/contracts.md ## Keys).
function keyUrl(api: Api, fingerprint: string): string {
  return api.storage.from("keys").getPublicUrl(`${fingerprint}.asc`).data.publicUrl;
}

async function loadKeyFile(api: Api, fingerprint: string): Promise<Result<string>> {
  try {
    const response = await fetch(keyUrl(api, fingerprint));
    if (response.ok) return { data: await response.text() };
    return { failure: { code: "unavailable", message: "Couldn't load the key file." } };
  } catch {
    return { failure: { code: "network", message: "Couldn't reach Wax. Check your connection." } };
  }
}

// Same name as the Edge Functions use (supabase/functions/_domain/messages.ts keyFileName).
function keyFileName(username: string, fingerprint: string): string {
  return `wax-key-${username}-${fingerprint}.asc`;
}

// A user's key file under the name the message commands expect.
function KeyFileLink({ api, username, fingerprint }: {
  api: Api;
  username: string;
  fingerprint: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(() => loadKeyFile(api, fingerprint), setText);
  }, [fingerprint]);
  if (error) return error;
  if (text === null) return <span>Loading key file…</span>;
  return <DownloadLink file={keyFileName(username, fingerprint)} text={text} />;
}

// "key published … · GitHub @x ✓": what search results and new senders show.
function summary(publishedAt: string | null | undefined, github: string[]): string {
  const key = publishedAt ? `key published ${ago(publishedAt)}` : "no key";
  const proofs = github.length
    ? github.map((account) => `GitHub @${account} ✓`).join(", ")
    : "no GitHub proof";
  return `${key} · ${proofs}`;
}

// Sending and receiving need the signed-in user's current key.
function NeedsKey() {
  return (
    <p>
      <a href="#/me">Publish a key</a> to send and receive messages.
    </p>
  );
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

type SearchResult = Database["api"]["CompositeTypes"]["search_result"];

// Search as you type; a late response never replaces a newer one.
function Home({ api }: { api: Api }) {
  const { account } = useSession();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const latest = useRef(0);
  const { run, error } = useCall();
  useEffect(() => {
    const request = ++latest.current;
    if (!query.trim()) return setResults(null);
    const timer = setTimeout(() => {
      run(
        async () => fromRpc(await api.rpc("search", { query: query.trim() })),
        (rows) => request === latest.current && setResults(rows),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  return (
    <>
      <h1>Wax</h1>
      <p>
        A directory of OpenPGP keys, linked to GitHub accounts, and a way to send signed, encrypted
        messages. Your private key never leaves your machine: Wax shows you gpg commands to run.
      </p>
      {account.value === null && (
        <p>
          <a href="#/login">Sign in or sign up</a>
        </p>
      )}
      <input
        type="search"
        placeholder="Search usernames"
        value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
      {error}
      <ul class="results">
        {results?.map((result) => (
          <li key={result.username}>
            <div class="summary">
              <a href={`#/u/${result.username}`}>
                <Handle username={result.username!} fingerprint={result.fingerprint} />
              </a>
              <span>{summary(result.published_at, result.github ?? [])}</span>
            </div>
          </li>
        ))}
      </ul>
      {results?.length === 0 && <p>No one found.</p>}
    </>
  );
}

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

// Sign-up (publishing a key), then the user's own profile.
function Me({ api }: { api: Api }) {
  const own = useSession().profile.value;
  if (!own?.keys) return <p>Loading…</p>;
  // After revoking their key, the user publishes a new one (signed by it alone).
  if (!currentKey(own.keys)) return <PublishKey api={api} again={own.keys.length > 0} />;
  return <ProfileView api={api} profile={own} own />;
}

// Anyone's profile, signed in or not.
function ProfilePage({ api, name }: { api: Api; name: string }) {
  const [loaded, setLoaded] = useState<Profile | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(async () => fromRpc(await api.rpc("profile", { username: name })), setLoaded);
  }, [name]);
  if (error) return error;
  if (!loaded) return <p>Loading…</p>;
  if (!loaded.username) return <p>No user @{name}.</p>;
  return <ProfileView api={api} profile={loaded} />;
}

// `own`: the signed-in user's profile on #/me, where they add and remove proofs.
function ProfileView({ api, profile, own }: { api: Api; profile: Profile; own?: boolean }) {
  const { username, profile: mine } = useSession();
  const keys = profile.keys ?? [];
  const key = currentKey(keys);
  const canSend = key && username.value && profile.username !== username.value &&
    currentKey(mine.value?.keys);
  return (
    <>
      <h1>
        <Handle username={profile.username!} fingerprint={key?.fingerprint} />
      </h1>
      <h2>Key</h2>
      {key
        ? (
          <>
            <code class="fingerprint">{short(key.fingerprint!)}</code>
            <p>Anyone can import it:</p>
            <CopyBox
              text={`curl -sf ${keyUrl(api, key.fingerprint!)} | gpg --import`}
              hint={`Check that gpg prints ${short(key.fingerprint!)}.`}
            />
          </>
        )
        : <p>{keys.length > 0 ? "Key revoked; no current key." : "No published key."}</p>}
      {canSend && (
        <div class="row">
          <button type="button" onClick={() => go(`#/send/${profile.username}`)}>
            Send message
          </button>
        </div>
      )}
      {profile.username === username.value && (
        <p>
          <a href="#/settings">Manage your keys</a>
        </p>
      )}
      <Proofs api={api} proofs={profile.proofs ?? []} own={own} />
      {keys.length > 0 && <KeyHistory api={api} keys={keys} />}
    </>
  );
}

function Proofs({ api, proofs, own }: { api: Api; proofs: ProfileProof[]; own?: boolean }) {
  const { reloadProfile } = useSession();
  const { busy, run, error } = useCall();
  return (
    <>
      <h2>GitHub</h2>
      {proofs.length === 0 && <p>No GitHub proof.</p>}
      <ul class="keys">
        {proofs.map((proof) => (
          <li key={proof.id}>
            <a href={`https://gist.github.com/${proof.github}/${proof.gist_id}`}>@{proof.github}</a>
            <span class="meta">
              {proof.stale
                ? <span class="stale">made with an older key</span>
                : <span class="ok">verified {ago(proof.verified_at!)}</span>}
              {own && (
                <button
                  type="button"
                  class="secondary"
                  disabled={busy}
                  onClick={() =>
                    run(
                      async () => fromRpc(await api.rpc("remove_github_proof", { id: proof.id! })),
                      reloadProfile,
                    )}
                >
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {error}
      {own && (
        <p>
          <a href="#/me/github">Add a GitHub proof</a>
        </p>
      )}
    </>
  );
}

// One page of numbered steps, each shown once the previous one is done: GitHub username, the
// proof command (proof-statement), the gist, its URL (verify-proof).
function GithubProof({ api }: { api: Api }) {
  const { profile, reloadProfile } = useSession();
  const [typed, setTyped] = useState("");
  const [proof, setProof] = useState<{ github: string; statement: string } | null>(null);
  const [gistUrl, setGistUrl] = useState("");
  const statement = useCall();
  const verify = useCall();
  if (!profile.value?.keys) return <p>Loading…</p>;
  if (!currentKey(profile.value.keys)) {
    return (
      <p>
        <a href="#/me">Publish a key</a> before adding a GitHub proof.
      </p>
    );
  }
  const github = typed.trim();
  const file = proof && `wax-github-proof-${proof.github}.asc`;
  return (
    <>
      <h1>Add a GitHub proof</h1>
      <p>Links your GitHub account to your key, through a public gist only you could create.</p>
      <ol>
        <li>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              statement.run(
                () => callFunction<{ statement: string }>(api, "proof-statement", { github }),
                (data) => setProof({ github, statement: data.statement }),
              );
            }}
          >
            <input
              placeholder="GitHub username"
              value={typed}
              onInput={(event) => setTyped(event.currentTarget.value)}
            />
            <button
              type="submit"
              disabled={!github || github === proof?.github || statement.busy}
            >
              {proof ? "Change" : "Next"}
            </button>
          </form>
          {statement.error}
        </li>
        {proof && (
          <>
            <li>
              Sign the proof:
              <CopyBox
                text={clearsignCommand(proof.statement, file!)}
                hint={`gpg asks for your passphrase, then writes ${file}.`}
              />
            </li>
            <li>
              Open <a href="https://gist.github.com" target="_blank">gist.github.com</a>{" "}
              as @{proof.github}, drag <code>{file}</code> into it, then create a{" "}
              <strong>public</strong> gist.
            </li>
            <li>
              Paste the gist's URL:
              <input
                placeholder={`https://gist.github.com/${proof.github}/…`}
                value={gistUrl}
                onInput={(event) => setGistUrl(event.currentTarget.value)}
              />
              {verify.error}
              <div class="row">
                <button
                  type="button"
                  disabled={!gistUrl.trim() || verify.busy}
                  onClick={() =>
                    verify.run(
                      () => callFunction(api, "verify-proof", { gistUrl: gistUrl.trim() }),
                      async () => {
                        await reloadProfile();
                        go("#/me");
                      },
                    )}
                >
                  Verify
                </button>
              </div>
            </li>
          </>
        )}
      </ol>
    </>
  );
}

function KeyHistory({ api, keys }: { api: Api; keys: ProfileKey[] }) {
  return (
    <>
      <h2>Key history</h2>
      <ul class="keys">
        {keys.map((record) => (
          <li>
            <code class="fingerprint">{short(record.fingerprint!)}</code>
            <span class="meta">
              <a href={keyUrl(api, record.fingerprint!)}>key file</a>
              {" · "}
              published {ago(record.published_at!)}
              {record.revoked_at
                ? <span class="stale">revoked {ago(record.revoked_at)}</span>
                : record.replaced_by
                ? <span class="meta-note">replaced</span>
                : <span class="ok">current</span>}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

// Two pages, one command each: export the key (then key-challenge), then sign the challenge
// (then publish-key). Replacing a key signs with the new and the current key.
function PublishKey(
  { api, replacing, again }: { api: Api; replacing?: ProfileKey; again?: boolean },
) {
  const [typed, setTyped] = useState("");
  const [started, setStarted] = useState<{ publicKey: string; challenge: KeyChallenge } | null>(
    null,
  );
  const { reloadProfile } = useSession();
  const { busy, run, error } = useCall();
  const names = replacing || again
    ? ["New public key", "Sign challenge"]
    : ["Username", "Public key", "Sign challenge"];
  const offset = names.length === 2 ? 0 : 1;

  if (!started) {
    // gpg prints fingerprints in groups of four; accept that and normalize.
    const normalized = typed.replaceAll(" ", "").toUpperCase();
    const fingerprint = /^([0-9A-F]{40}|[0-9A-F]{64})$/.test(normalized) ? normalized : "";
    const keyFile = `wax-public-key-${fingerprint}.asc`;
    return (
      <>
        <Steps current={offset} names={names} />
        <h1>{replacing ? "Replace your key" : "Publish your public key"}</h1>
        {again && (
          <Notice>Your key is revoked. Publish a new one, signed by the new key alone.</Notice>
        )}
        <label>
          {replacing || again ? "Your new key's" : "Your key's"} fingerprint (shown by{" "}
          <code>gpg --list-keys</code>)
          <input
            value={typed}
            placeholder="40 hex characters"
            onInput={(event) => setTyped(event.currentTarget.value)}
          />
        </label>
        {fingerprint
          ? (
            <>
              <p>Export the public key:</p>
              <CopyBox
                text={`gpg --armor --export --output ${keyFile} ${fingerprint}`}
                hint={`Writes ${keyFile} in the current directory.`}
              />
              {error}
              <FileBox
                file={keyFile}
                submit="Next"
                busy={busy}
                onSubmit={(publicKey) => {
                  run(
                    () => callFunction<KeyChallenge>(api, "key-challenge", { publicKey }),
                    (challenge) => setStarted({ publicKey, challenge }),
                  );
                }}
              />
            </>
          )
          : typed && <p class="error">A fingerprint is 40 hex characters (spaces are fine).</p>}
      </>
    );
  }

  const { publicKey, challenge } = started;
  const fingerprint = challenge.fingerprint;
  const challengeFile = `wax-key-challenge-${fingerprint}.asc`;
  const signers = replacing ? [fingerprint, replacing.fingerprint!] : [fingerprint];
  return (
    <>
      <Steps current={offset + 1} names={names} />
      <h1>Prove you hold the private key</h1>
      <p>
        Key <code>{short(fingerprint)}</code>. Its user IDs become public:
      </p>
      <ul>
        {challenge.userIds.map((userId) => <li key={userId}>{userId}</li>)}
      </ul>
      <p>
        Sign this challenge within 10 minutes{replacing
          ? (
            <>
              , with the new key and your current key <code>{short(replacing.fingerprint!)}</code>
            </>
          )
          : ""}:
      </p>
      <CopyBox
        text={clearsignCommand(challenge.challenge, challengeFile, signers)}
        hint={`gpg asks for your passphrase, then writes ${challengeFile}.`}
      />
      {error}
      <FileBox
        file={challengeFile}
        submit={replacing ? "Replace key" : "Publish key"}
        busy={busy}
        onSubmit={(signed) => {
          run(
            () => callFunction(api, "publish-key", { publicKey, signed }),
            async () => {
              await reloadProfile();
              go("#/me");
            },
          );
        }}
      />
      <p>
        <button type="button" class="secondary" onClick={() => setStarted(null)}>
          Start over
        </button>
      </p>
    </>
  );
}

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

type InboxMessage = Database["api"]["CompositeTypes"]["inbox_message"];

function Inbox({ api }: { api: Api }) {
  const { profile, reloadUnread } = useSession();
  const [messages, setMessages] = useState<InboxMessage[] | null>(null);
  const { busy, run, error } = useCall();
  const reload = () =>
    run(async () => fromRpc(await api.rpc("inbox")), (rows) => {
      setMessages(rows);
      reloadUnread();
    });
  useEffect(() => {
    reload();
  }, []);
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

type Message = Database["api"]["CompositeTypes"]["message"];

// A received (`inbox`) or sent (`outbox`) message: download it and decrypt it with gpg.
function MessagePage({ api, id, box }: { api: Api; id: string; box: "inbox" | "outbox" }) {
  const { reloadUnread } = useSession();
  const [message, setMessage] = useState<Message | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(async () => fromRpc(await api.rpc("message", { id })), async (loaded) => {
      setMessage(loaded);
      if (box !== "inbox") return;
      // Opening it is what makes it read; a failure only leaves it counted as unread.
      const marked = fromRpc(await api.rpc("mark_read", { id }));
      if (marked.failure) return console.error(marked.failure);
      reloadUnread();
    });
  }, [id]);
  const back = (
    <p>
      <a href={`#/${box}`}>← {box === "inbox" ? "Inbox" : "Outbox"}</a>
    </p>
  );
  if (error) return <>{back}{error}</>;
  if (!message) return <p>Loading…</p>;
  const encrypted = innerMessage(message.signed!) ?? "";
  if (box === "outbox") {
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

function ReplaceKey({ api }: { api: Api }) {
  const keys = useSession().profile.value?.keys;
  if (!keys) return <p>Loading…</p>;
  const key = currentKey(keys);
  if (!key) return <PublishKey api={api} again />;
  return <PublishKey api={api} replacing={key} />;
}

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

// ---------------------------------------------------------------------------
// Layout and router
// ---------------------------------------------------------------------------

function Nav() {
  const { account, username, profile, unread } = useSession();
  const name = username.value;
  const count = unread.value ?? 0;
  return (
    <NavBar
      dot={count > 0}
      links={account.value && (
        <div class="links" id="nav-links">
          <a href="#/me">
            {name
              ? (
                <Handle
                  username={name}
                  fingerprint={currentKey(profile.value?.keys)?.fingerprint}
                />
              )
              : "Finish sign-up"}
          </a>
          {currentKey(profile.value?.keys) && (
            <>
              <a href="#/inbox">Inbox{count > 0 && ` (${count})`}</a>
              <a href="#/outbox">Outbox</a>
            </>
          )}
          <a href="#/settings">Settings</a>
        </div>
      )}
    >
      {account.value === null && <a href="#/login">Sign in</a>}
    </NavBar>
  );
}

function Page({ api }: { api: Api }) {
  const { account, username } = useSession();
  const [, first, second] = useUi().route.value.slice(1).split("/");
  // Signed in without a username: always choose one first.
  if (account.value && username.value === null) return <ChooseUsername api={api} />;
  if (first === "" || first === undefined) return <Home api={api} />;
  if (first === "u" && second) return <ProfilePage api={api} name={second} />;
  if (first === "login") return <Login api={api} />;
  if (account.value === undefined || (account.value && username.value === undefined)) {
    return <p>Loading…</p>;
  }
  if (!account.value) {
    return (
      <p>
        <a href="#/login">Sign in</a> first.
      </p>
    );
  }
  if (first === "me" && !second) return <Me api={api} />;
  if (first === "me" && second === "github") return <GithubProof api={api} />;
  if (first === "send" && second) return <Send api={api} name={second} />;
  if (first === "inbox") {
    return second ? <MessagePage api={api} id={second} box="inbox" /> : <Inbox api={api} />;
  }
  if (first === "outbox") {
    return second ? <MessagePage api={api} id={second} box="outbox" /> : <Outbox api={api} />;
  }
  if (first === "settings" && !second) return <Settings api={api} />;
  if (first === "settings" && second === "replace") return <ReplaceKey api={api} />;
  if (first === "settings" && second === "revoke") return <RevokeKey api={api} />;
  if (first === "settings" && second === "delete") return <DeleteAccount api={api} />;
  return <p>Not found.</p>;
}

// Owns all client state: the route and seal colours (UiState) and the session.
function App({ api }: { api: Api }) {
  const [ui] = useState<UiState>(() => ({
    route: signal(currentRoute()),
    validity: signal(loadValidity()),
  }));
  const [session] = useState(() => createSession(api));
  useEffect(() => followRoute((route) => (ui.route.value = route)), []);
  useEffect(() => followAuth(api, (next) => switchAccount(api, session, next)), []);
  return (
    <UiContext.Provider value={ui}>
      <SessionContext.Provider value={session}>
        <Nav />
        <main key={ui.route.value}>
          <Page api={api} />
        </main>
      </SessionContext.Provider>
    </UiContext.Provider>
  );
}

export { App };
