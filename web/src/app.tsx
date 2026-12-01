// The app: layout and router; each route's page is in pages/. Flows: docs/ui.md; calls:
// docs/contracts.md.
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { ChooseUsername } from "./pages/choose-username.tsx";
import { DeleteAccount } from "./pages/delete-account.tsx";
import { GithubProof } from "./pages/github-proof.tsx";
import { Home } from "./pages/home.tsx";
import { InboxMessage } from "./pages/inbox-message.tsx";
import { Inbox } from "./pages/inbox.tsx";
import { Login } from "./pages/login.tsx";
import { Me } from "./pages/me.tsx";
import { OutboxMessage } from "./pages/outbox-message.tsx";
import { Outbox } from "./pages/outbox.tsx";
import { ProfilePage } from "./pages/profile.tsx";
import { ReplaceKey } from "./pages/replace-key.tsx";
import { RevokeKey } from "./pages/revoke-key.tsx";
import { Send } from "./pages/send.tsx";
import { Settings } from "./pages/settings.tsx";
import { currentRoute, followRoute } from "./route.ts";
import {
  createSession,
  currentKey,
  followAuth,
  followInbox,
  SessionContext,
  switchAccount,
  useSession,
} from "./session.tsx";
import type { Api } from "./supabase.ts";
import { Handle, NavBar, UiContext, type UiState, useUi } from "./ui.tsx";
import { loadValidity } from "./validity.ts";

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
    return second ? <InboxMessage api={api} id={second} /> : <Inbox api={api} />;
  }
  if (first === "outbox") {
    return second ? <OutboxMessage api={api} id={second} /> : <Outbox api={api} />;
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
  const userId = session.account.value?.userId;
  useEffect(() => {
    if (!userId) return;
    return followInbox(api, userId, () => {
      session.reloadUnread();
      session.inboxVersion.value++;
    });
  }, [userId]);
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
