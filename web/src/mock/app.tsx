// UI mock: the pages from docs/ui.md not built in the real app yet, backed by ./data.ts.
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { currentRoute, followRoute, go } from "../route.ts";
import { Handle, NavBar, Notice, UiContext, type UiState, useUi } from "../ui.tsx";
import { session, signInAsAlice, signOut, validity } from "./data.ts";

// Signed-in links; signing in happens through the mock controls.
function Nav() {
  const user = session.value;
  return (
    <NavBar
      links={user && (
        <div class="links" id="nav-links">
          <Handle username={user.username} />
          <a href="#/settings">Settings</a>
        </div>
      )}
    />
  );
}

function MockControls() {
  return (
    <aside class="mock-controls">
      <strong>Mock controls</strong>
      <button type="button" onClick={() => (signInAsAlice(), go("#/settings"))}>
        Sign in as @alice
      </button>
      <button type="button" onClick={() => location.reload()}>Reset</button>
    </aside>
  );
}

function RequireSignIn() {
  return <p>Use “Sign in as @alice” in the mock controls (sign-up is in the real app).</p>;
}

// Everything but deleting the account is in the real app (web/src/app.tsx).
function Settings() {
  if (!session.value) return <RequireSignIn />;
  return (
    <>
      <h1>Settings</h1>
      <h2>Account</h2>
      <div class="row">
        <button type="button" class="danger" onClick={() => go("#/settings/delete")}>
          Delete account
        </button>
      </div>
    </>
  );
}

function DeleteAccount() {
  const [typed, setTyped] = useState("");
  const username = session.value?.username;
  if (!username) return <RequireSignIn />;
  return (
    <>
      <h1>Delete your account</h1>
      <Notice>
        Removes your profile, keys, proofs and messages. @{username} can never be claimed again.
      </Notice>
      <label>
        Type your username to confirm
        <input value={typed} onInput={(event) => setTyped(event.currentTarget.value)} />
      </label>
      <button type="button" class="danger" disabled={typed !== username} onClick={signOut}>
        Delete account
      </button>
    </>
  );
}

function Page() {
  const [, first, second] = useUi().route.value.slice(1).split("/");
  if (first === "settings") return second === "delete" ? <DeleteAccount /> : <Settings />;
  return (
    <p>
      Everything else is in the <a href="./">app</a>. Mock pages:{" "}
      <a href="#/settings">#/settings</a>.
    </p>
  );
}

function MockApp() {
  const [ui] = useState<UiState>(() => ({ route: signal(currentRoute()), validity }));
  useEffect(() => followRoute((route) => (ui.route.value = route)), []);
  return (
    <UiContext.Provider value={ui}>
      <Nav />
      <main key={ui.route.value}>
        <Page />
      </main>
      <MockControls />
    </UiContext.Provider>
  );
}

export { MockApp };
