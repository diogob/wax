// Building blocks shared by the app's pages.
import type { Signal } from "@preact/signals";
import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { Database } from "../../supabase/functions/_glue/db.types.ts";
import { innerMessage } from "./message.ts";
import { go } from "./route.ts";
import {
  currentKey,
  type Profile,
  type ProfileKey,
  type ProfileProof,
  useSession,
} from "./session.tsx";
import type { Api } from "./supabase.ts";
import { callFunction, type Failure, fromRpc, type Result, retryable } from "./call.ts";
import { type Levels, validityOf } from "./validity.ts";

// What the building blocks read from the page: the route (NavBar) and the viewer's key validity
// (Seal). App creates it and provides it with <UiContext.Provider>.
type UiState = { route: Signal<string>; validity: Signal<Levels> };

const UiContext = createContext<UiState | null>(null);

function useUi(): UiState {
  const state = useContext(UiContext);
  if (!state) throw new Error("useUi outside <UiContext.Provider>");
  return state;
}

function CopyBox({ text, hint }: { text: string; hint?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <>
      <div class="copybox">
        <pre>{text}</pre>
        <button type="button" onClick={copy}>{copied ? "Copied ✓" : "Copy command"}</button>
      </div>
      {hint && <p class="hint">{hint}</p>}
    </>
  );
}

// Inline command that copies itself on click (preventDefault: inside a <label> it would focus the
// input instead).
function CopyCode({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (event: Event) => {
    event.preventDefault();
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <code class="copycode" title="Click to copy" onClick={copy}>
      {text}
      {copied ? " ✓ copied" : ""}
    </code>
  );
}

type Chosen = { name: string; text: string };

// The command writes its output to a file; the user drops or picks that file here. `extra`
// renders more buttons next to submit, and can fill in a file.
function FileBox(
  { file, submit, busy, onSubmit, extra, armored = true }: {
    file: string;
    // false: any text file (onSubmit checks it); true: must be ASCII-armored gpg output.
    armored?: boolean;
    submit: string;
    busy?: boolean;
    onSubmit: (text: string) => string | void;
    extra?: (choose: (chosen: Chosen) => void) => ComponentChildren;
  },
) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const choose = async (picked: File | undefined) => {
    if (!picked) return;
    setError("");
    setChosen({ name: picked.name, text: await picked.text() });
  };
  const send = () => {
    if (!chosen) return;
    if (armored && !chosen.text.includes("-----BEGIN PGP")) {
      return setError(`${chosen.name} doesn't look like gpg output.`);
    }
    setError(onSubmit(chosen.text) ?? "");
  };
  return (
    <div class="filebox">
      <label
        class={dragging ? "drop dragging" : "drop"}
        onDragOver={(event) => (event.preventDefault(), setDragging(true))}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          choose(event.dataTransfer?.files[0]);
        }}
      >
        {chosen
          ? (
            <span>
              Selected <code>{chosen.name}</code>
            </span>
          )
          : (
            <span>
              Drop <code>{file}</code> here, or click to choose it
            </span>
          )}
        <input
          type="file"
          accept=".asc,.rev,text/plain"
          onChange={(event) => choose(event.currentTarget.files?.[0])}
        />
      </label>
      {error && <p class="error">{error}</p>}
      <div class="row">
        <button type="button" disabled={!chosen || busy} onClick={send}>
          {busy ? "Working…" : submit}
        </button>
        {extra?.((picked) => (setError(""), setChosen(picked)))}
      </div>
    </div>
  );
}

function Steps({ current, names }: { current: number; names: string[] }) {
  return (
    <ol class="steps">
      {names.map((name, index) => (
        <li class={index === current ? "current" : index < current ? "done" : ""}>{name}</li>
      ))}
    </ol>
  );
}

function ago(timestamp: string): string {
  const days = Math.floor((Date.now() - Date.parse(timestamp)) / 86_400_000);
  if (days < 1) return "today";
  if (days < 60) return `${days} day${days === 1 ? "" : "s"} ago`;
  return `${Math.floor(days / 30)} months ago`;
}

function short(fingerprint: string): string {
  return fingerprint.match(/.{4}/g)!.join(" ");
}

/** Clearsigns `statement` into `file`, with one -u per signing key (fingerprints). */
function clearsignCommand(statement: string, file: string, signers: string[] = []): string {
  const users = signers.map((fingerprint) => ` -u ${fingerprint}`).join("");
  return `printf '%s\\n' '${statement}' \\\n  | gpg${users} --clearsign --output ${file}`;
}

/** Creates a key (Ed25519 signing + Curve25519 encryption subkey, 2 years) for "name <email>". */
function genKeyCommand(name: string, email: string): string {
  const userId = [name.trim(), email.trim() && `<${email.trim()}>`].filter(Boolean).join(" ");
  const quoted = `'${userId.replaceAll("'", `'\\''`)}'`;
  return `gpg --quick-gen-key ${quoted} future-default default 2y`;
}

// Installs a macOS passphrase dialog and points gpg-agent at it (then restarts the agent).
const pinentryMacCommand = 'brew install pinentry-mac && echo "pinentry-program ' +
  '$(brew --prefix)/bin/pinentry-mac" >> ~/.gnupg/gpg-agent.conf && gpgconf --kill gpg-agent';

// Collapsed help for users without a key: name and email fields that fill in the gpg command.
function GenerateKey() {
  const { account, username } = useSession();
  const [name, setName] = useState(username.value ?? "");
  const [email, setEmail] = useState(account.value?.email ?? "");
  return (
    <details>
      <summary>Don't have a key yet?</summary>
      <p>
        Need gpg? macOS: <CopyCode text="brew install gnupg" />; Linux: your package manager's{" "}
        <code>gnupg</code>; Windows: <a href="https://gpg4win.org">Gpg4win</a>.
      </p>
      <p class="hint">
        On macOS, if gpg can't ask for your passphrase in the terminal, install a dialog:{" "}
        <CopyCode text={pinentryMacCommand} />
      </p>
      <p>Create one with gpg. The name and email become public on Wax.</p>
      <label>
        Name in your key (public, can differ from your Wax username)
        <input value={name} onInput={(event) => setName(event.currentTarget.value)} />
      </label>
      <label>
        Email
        <input
          type="email"
          value={email}
          onInput={(event) => setEmail(event.currentTarget.value)}
        />
      </label>
      <CopyBox
        text={genKeyCommand(name, email)}
        hint="gpg asks for a passphrase, then prints the fingerprint: paste it below. The key expires in 2 years; extend it with gpg --quick-set-expire."
      />
    </details>
  );
}

// A file made in the browser, saved under `file` (the name the next command uses).
function DownloadLink({ file, text }: { file: string; text: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const created = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [text]);
  return <a href={url} download={file}>Download {file}</a>;
}

function Notice({ children }: { children: ComponentChildren }) {
  return <p class="notice">{children}</p>;
}

// A failed call: its message, and Retry when sending the same request again may work.
function ErrorNotice({ failure, onRetry }: { failure: Failure; onRetry: () => void }) {
  return (
    <div class="error">
      <p>{failure.message}</p>
      {retryable(failure) && (
        <button type="button" class="secondary" onClick={onRetry}>Retry</button>
      )}
    </div>
  );
}

// System → light → dark. The CSS uses light-dark(), which follows color-scheme on <html>.
const themes = ["system", "light", "dark"] as const;
type Theme = (typeof themes)[number];
// 16px line icons, drawn with currentColor.
const themeIcons: Record<Theme, string> = {
  system: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2Z",
  light:
    "M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1",
  dark: "M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7Z",
};

function applyTheme(theme: Theme) {
  document.documentElement.style.colorScheme = theme === "system" ? "light dark" : theme;
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem("wax-theme") as Theme | null) ?? "system",
  );
  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem("wax-theme", theme);
  }, [theme]);
  const next = themes[(themes.indexOf(theme) + 1) % themes.length]!;
  return (
    <button
      type="button"
      class="theme"
      title={`Theme: ${theme}. Click for ${next}.`}
      aria-label={`Theme: ${theme}`}
      onClick={() => setTheme(next)}
    >
      <svg
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d={themeIcons[theme]} />
        {theme === "system" && <path fill="currentColor" d="M8 2a6 6 0 0 0 0 12Z" />}
      </svg>
    </button>
  );
}

// On narrow screens `links` fold behind a menu button (CSS decides when); `children` stay
// visible. `dot` marks the closed menu (unread messages).
function NavBar(
  { links, dot, children }: {
    links?: ComponentChildren;
    dot?: boolean;
    children?: ComponentChildren;
  },
) {
  const { route } = useUi();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route.value]);
  return (
    <nav class={open ? "open" : ""}>
      <a href="#/" class="brand">Wax</a>
      {links}
      {children}
      <ThemeToggle />
      {links && (
        <button
          type="button"
          class="menu"
          aria-expanded={open}
          aria-controls="nav-links"
          aria-label="Menu"
          onClick={() => setOpen(!open)}
        >
          <svg
            viewBox="0 0 16 16"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d={open ? "M4 4l8 8M12 4l-8 8" : "M2.5 4.5h11M2.5 8h11M2.5 11.5h11"} />
          </svg>
          {!open && dot && <span class="dot" />}
        </button>
      )}
    </nav>
  );
}

// A wax seal stamped with the user's initial. The blob's outline is derived from the user's current
// key's fingerprint, so a changed shape means a different key; with no current key it's a plain
// circle. The colour comes from the CSS variable --wax, set by the key's validity in the viewer's
// gpg (style.css): red for unknown, along the spectrum to blue for ultimate.
function sealOutline(fingerprint: string): string {
  const seed = [...fingerprint].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7);
  // A number in [0, 1) per point and purpose, from the seed; the same every render.
  const random = (index: number, salt: number) => {
    const mixed = Math.imul(seed ^ (index * 2654435761) ^ (salt * 40503), 2246822519);
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32;
  };
  const count = 13;
  const points = Array.from({ length: count }, (_, index) => {
    // Lumps from just outside the ring (13.5) to the edge of the box (20).
    const radius = 13.5 + random(index, 1) ** 0.7 * 6.5;
    const angle = ((index + (random(index, 2) - 0.5) * 0.6) / count) * 2 * Math.PI;
    return { x: 20 + radius * Math.cos(angle), y: 20 + radius * Math.sin(angle) };
  });
  // Smooth closed curve: each point is a control point, midpoints are on the curve.
  const midpoint = (index: number) => {
    const from = points[index % count]!;
    const to = points[(index + 1) % count]!;
    return `${((from.x + to.x) / 2).toFixed(2)} ${((from.y + to.y) / 2).toFixed(2)}`;
  };
  const curves = points.map((point, index) =>
    `Q ${point.x.toFixed(2)} ${point.y.toFixed(2)} ${midpoint(index)}`
  );
  return `M ${midpoint(count - 1)} ${curves.join(" ")} Z`;
}

// `fingerprint`: the user's current key, if any.
function Seal({ username, fingerprint }: { username: string; fingerprint?: string | null }) {
  const { validity } = useUi();
  const initial = username[0]!.toUpperCase();
  return (
    <svg
      class="seal"
      data-validity={validityOf(validity.value, fingerprint)}
      viewBox="0 0 40 40"
      aria-hidden="true"
    >
      {fingerprint
        ? <path class="seal-wax" d={sealOutline(fingerprint)} />
        : <circle class="seal-wax" cx="20" cy="20" r="17" />}
      <circle class="seal-ring" cx="20" cy="20" r="11.5" />
      <text class="seal-shine" x="20" y="20.8">{initial}</text>
      <text class="seal-letter" x="20" y="20">{initial}</text>
    </svg>
  );
}

// Wax's own seal for the home page: the default red, a fixed outline, and a W pressed into it,
// drawn as one stroke so it takes the wax colours like a user's initial does.
const wPath = "M13.5 14.5 L16.6 25.5 L20 17.5 L23.4 25.5 L26.5 14.5";

function WaxSeal() {
  return (
    <svg class="seal wax-seal" viewBox="0 0 40 40" aria-hidden="true">
      <path class="seal-wax" d={sealOutline("wax")} />
      <circle class="seal-ring" cx="20" cy="20" r="11.5" />
      <path class="wax-shine" d={wPath} transform="translate(0 0.8)" />
      <path class="wax-mark" d={wPath} />
    </svg>
  );
}

function Handle({ username, fingerprint }: { username: string; fingerprint?: string | null }) {
  return (
    <span class="handle">
      <Seal username={username} fingerprint={fingerprint} />
      <span>@{username}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Shared by several pages
// ---------------------------------------------------------------------------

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

// `own`: the signed-in user's profile on #/me, where they add and remove proofs.
function ProfileView({ api, profile, own }: { api: Api; profile: Profile; own?: boolean }) {
  const { account, username, profile: mine } = useSession();
  const { validity } = useUi();
  const keys = profile.keys ?? [];
  const key = currentKey(keys);
  const canSend = key && username.value && profile.username !== username.value &&
    currentKey(mine.value?.keys);
  return (
    <>
      <h1>
        <Handle username={profile.username!} fingerprint={key?.fingerprint} />
      </h1>
      {account.value && Object.keys(validity.value).length === 0 && (
        <Notice>
          Seals are red until this browser knows how your gpg rates each key.{" "}
          <a href="#/settings">Import your key validity in Settings</a> to colour them.
        </Notice>
      )}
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

function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
    </svg>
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
                  class="icon-button"
                  title={`Remove the @${proof.github} proof`}
                  aria-label={`Remove the @${proof.github} proof`}
                  disabled={busy}
                  onClick={() =>
                    confirm(`Remove the @${proof.github} GitHub proof from your profile?`) &&
                    run(
                      async () => fromRpc(await api.rpc("remove_github_proof", { id: proof.id! })),
                      reloadProfile,
                    )}
                >
                  <TrashIcon />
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
        {!replacing && !again && <GenerateKey />}
        <label>
          {replacing || again ? "Your new key's" : "Your key's"} fingerprint (shown by{" "}
          <CopyCode text="gpg --list-keys" />)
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

type Message = Database["api"]["CompositeTypes"]["message"];

// One message for the message pages: loads it, and `back` links to its list. `encrypted` is
// what users download (web/src/message.ts).
function useMessage(api: Api, id: string, box: "inbox" | "outbox", onLoaded?: () => void) {
  const [message, setMessage] = useState<Message | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(async () => fromRpc(await api.rpc("message", { id })), (loaded) => {
      setMessage(loaded);
      onLoaded?.();
    });
  }, [id]);
  const back = (
    <p>
      <a href={`#/${box}`}>← {box === "inbox" ? "Inbox" : "Outbox"}</a>
    </p>
  );
  const encrypted = message ? innerMessage(message.signed!) ?? "" : "";
  return { message, error, back, encrypted };
}

export {
  ago,
  clearsignCommand,
  CopyBox,
  DownloadLink,
  ErrorNotice,
  FileBox,
  Handle,
  KeyFileLink,
  keyFileName,
  keyUrl,
  loadKeyFile,
  NavBar,
  NeedsKey,
  Notice,
  ProfileView,
  PublishKey,
  Seal,
  short,
  Steps,
  summary,
  UiContext,
  useCall,
  useMessage,
  useUi,
  WaxSeal,
};
export type { UiState };
