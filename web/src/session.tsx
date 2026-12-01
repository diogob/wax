// The signed-in user: auth session, username, own profile and unread count. App creates the
// state (createSession) and provides it with <SessionContext.Provider>; pages read it with
// useSession().
import { type Signal, signal } from "@preact/signals";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { fromRpc, type Result } from "./call.ts";
import type { Database } from "../../supabase/functions/_glue/db.types.ts";
import type { Api } from "./supabase.ts";

type Profile = Database["api"]["CompositeTypes"]["profile"];
type ProfileKey = Database["api"]["CompositeTypes"]["profile_key"];
type ProfileProof = Database["api"]["CompositeTypes"]["profile_proof"];
type Account = { userId: string; email: string };

/**
 * Calls `onChange` with the signed-in account (null when signed out): once on start, then
 * whenever the user changes (not on token refreshes). Returns the unsubscribe.
 */
function followAuth(api: Api, onChange: (account: Account | null) => void): () => void {
  let previous: Account | null | undefined;
  const { data } = api.auth.onAuthStateChange((_event, session) => {
    // Back from a magic link: supabase-js exchanged ?code=…; drop it from the address bar.
    if (session && location.search.includes("code=")) {
      history.replaceState(null, "", location.pathname + location.hash);
    }
    const next = session ? { userId: session.user.id, email: session.user.email ?? "" } : null;
    if (previous !== undefined && next?.userId === previous?.userId) return;
    previous = next;
    // Not awaited inside the callback: supabase-js deadlocks on calls made from it.
    setTimeout(() => onChange(next));
  });
  return () => data.subscription.unsubscribe();
}

/** The caller's username; null until they claim one. */
async function loadUsername(api: Api): Promise<Result<string | null>> {
  // The generated type says string; it is null until the user claims a username.
  return fromRpc(await api.rpc("my_username"));
}

async function loadProfile(api: Api, username: string): Promise<Result<Profile>> {
  return fromRpc(await api.rpc("profile", { username }));
}

/** Sends a magic link that brings the user back to this page. */
async function signIn(api: Api, email: string): Promise<Result<null>> {
  const { error } = await api.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (!error) return { data: null };
  if (error.status === 429) {
    return { failure: { code: "bad_request", message: "Too many sign-in emails. Try later." } };
  }
  console.error(error);
  return { failure: { code: error.status ? "internal" : "network", message: error.message } };
}

async function signOut(api: Api) {
  await api.auth.signOut();
  location.hash = "#/";
}

/** The current key: the newest one, unless it is revoked. */
function currentKey(keys: ProfileKey[] | null | undefined): ProfileKey | undefined {
  const newest = keys?.[0];
  return newest && !newest.revoked_at ? newest : undefined;
}

// The signed-in user, created by App and read by pages with useSession(). Undefined while
// loading; username is null until the user claims one.
type Session = {
  account: Signal<Account | null | undefined>;
  username: Signal<string | null | undefined>;
  profile: Signal<Profile | undefined>;
  // Unread inbox messages (the nav shows them); undefined until loaded.
  unread: Signal<number | undefined>;
  // Bumped whenever the inbox changes elsewhere (Realtime); the Inbox page reloads on it.
  inboxVersion: Signal<number>;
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
  const inboxVersion = signal(0);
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
  return { account, username, profile, unread, inboxVersion, reloadProfile, reloadUnread };
}

// A new account (or signing out): forget the previous user's data, then load the new one's.
/**
 * Calls `onChange` whenever the user's inbox changes: a message arrives, or one is read or a
 * sender's status changes (also in another tab). The private channel `inbox:<user id>` carries
 * no data (docs/contracts.md "## Sender status"). Returns the unsubscribe.
 */
function followInbox(api: Api, userId: string, onChange: () => void): () => void {
  const channel = api.channel(`inbox:${userId}`, { config: { private: true } })
    .on("broadcast", { event: "changed" }, onChange);
  // The channel authorizes with the user's token; set it before subscribing.
  api.realtime.setAuth().then(() =>
    channel.subscribe((status, err) => {
      if (status === "CHANNEL_ERROR") console.error(err);
    })
  );
  return () => {
    api.removeChannel(channel);
  };
}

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

export {
  createSession,
  currentKey,
  followAuth,
  followInbox,
  loadProfile,
  loadUsername,
  SessionContext,
  signIn,
  signOut,
  switchAccount,
  useSession,
};
export type { Account, Profile, ProfileKey, ProfileProof, Session };
