// In-memory fake backend for the UI mock. Nothing here talks to Supabase.
import { signal } from "@preact/signals";
import type { Levels } from "../validity.ts";

type Session = { username: string };

const session = signal<Session | null>(null);
// Seal colours, as if imported from gpg; in memory only, not in localStorage.
const validity = signal<Levels>({});

/** Mock shortcut: a fully set-up account. */
function signInAsAlice() {
  session.value = { username: "alice" };
}

function signOut() {
  session.value = null;
  location.hash = "#/";
}

export { session, signInAsAlice, signOut, validity };
export type { Session };
