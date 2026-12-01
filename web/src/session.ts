// The signed-in user: auth session, username and own profile. No state here: the app keeps
// it (app.tsx Session).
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

export { currentKey, followAuth, loadProfile, loadUsername, signIn, signOut };
export type { Account, Profile, ProfileKey, ProfileProof };
