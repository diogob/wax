# UI

Pages and user flows. Calls: `docs/contracts.md`. Statements: `docs/statements.md`.

## Rules

- The client never handles private keys or plaintext. Private-key steps are a command to copy; the
  command writes its output to a named `wax-….asc` file (`gpg --output`), which the user drops on
  the page or picks with a file dialog. Files work the same on every OS, and the user keeps them to
  refer to later (e.g. the GitHub proof is uploaded to the gist as that file). Messages are
  downloaded as files too. Names include the fingerprint or message id, so they never collide.
- One copy button per page. A flow that needs more than one command becomes a wizard, one page per
  command (decided per flow). A flow with one command is a single page of numbered steps, each shown
  once the previous one is done.
- Messages have no subject: everything a sender writes is encrypted. A cold message is judged by its
  sender's profile, GitHub proofs and key history, so the inbox shows these prominently.
- Profiles and search are public (no sign-in needed).
- Every Wax handle is shown with its seal: an SVG wax seal stamped with the username's first letter.
  The outline is derived from the fingerprint of the user's current key, so a new key changes the
  shape; with no current key (none published, or revoked) the seal is a plain circle. The wax colour
  is the validity of the user's current key in the viewer's own gpg, along the spectrum: red unknown
  (the default, also for no key, never, expired or revoked), orange marginal, green full, blue
  ultimate (your own keys). Settings imports it from
  `gpg --list-keys --with-colons > wax-key-validity.txt`; it stays in the browser (localStorage,
  fingerprint → level) and is never sent to Wax. A new key is red until gpg validates it. Pages
  never load anything from third parties.

- Errors: a failed call shows its message. On `unavailable`, `internal` and network errors it also
  shows **Retry**, which sends the same request again (the first one may have succeeded; every call
  is idempotent). `bad_request` and `conflict` need the user to change something.

## Pages

| Route               | Who                 | Content                                            |
| ------------------- | ------------------- | -------------------------------------------------- |
| `#/`                | anyone              | What Wax is, search                                |
| `#/login`           | signed out          | Email form (magic link)                            |
| `#/u/:username`     | anyone              | Profile; "Send message"                            |
| `#/me`              | signed in           | Onboarding until done, then own profile and proofs |
| `#/me/github`       | signed in, with key | Add a GitHub proof                                 |
| `#/send/:user`      | signed in, with key | Send a message                                     |
| `#/inbox`           | signed in, with key | Received messages                                  |
| `#/inbox/:id`       | signed in, with key | One received message                               |
| `#/outbox`          | signed in           | Sent messages                                      |
| `#/outbox/:id`      | signed in           | One sent message                                   |
| `#/settings`        | signed in           | Key, ignored senders, account                      |
| `#/settings/delete` | signed in           | Delete account (type username to confirm)          |

## Flows

1. **Sign up**: email → magic link → choose username (a signed-in user without one is always sent
   here) → publish key: enter its fingerprint → copy the export command → drop the file → copy the
   challenge command → drop its output file → `#/me`. Without a key you can browse but not send or
   receive; the page says why.
2. **GitHub proof** (`#/me/github`, one page of numbered steps): enter GitHub username → copy the
   proof command → create a public gist from the output file → paste its URL → verified, or the
   reason it failed.
3. **Profile key**: the current key shows `curl -sf <key URL> | gpg --import` (the one copy button);
   each key in history links to its key URL (`docs/contracts.md` `## Keys`). Publishing shows the
   key's user IDs, which become public.
4. **Send**: search or open a profile (fingerprint, proofs, stale proofs after a key change, key
   history) → "Send message" (one page) → download `wax-key-<user>-<fingerprint>.asc` → copy the
   command, which encrypts to that file with `gpg -f` (no import), type the message → drop its
   output file. If one knock applies, say so.
5. **Inbox**: rows show sender, time and sender status; unread ones stand out, and the nav shows
   "Inbox (n)" and a dot on the closed menu. Opening a message marks it read.
   - `new`: sender's profile summary, "Show message" and "Ignore".
   - `accepted`: open the message: download `wax-from-<user>-<id>.asc` and the sender's key
     `wax-key-<user>-<fingerprint>.asc`, then copy `gpg --import <key> && gpg --decrypt <file>`.
     Importing lets gpg check the inner signature; re-importing a known key is harmless.
   - `ignored`: not listed.
6. **Outbox**: recipient and time; a message downloads as `wax-sent-to-<user>-<id>.asc`, then
   `gpg --decrypt <file>` (messages are encrypted to the sender too; no import needed).
7. **Settings**: replace key (same as publishing; the challenge command signs with
   `-u NEW -u CURRENT`), revoke any of your keys that isn't revoked yet (drop the `gpg --gen-revoke`
   output file, or the `openpgp-revocs.d/<FPR>.rev` gpg made with the key), ignored senders with
   "Un-ignore", import seal colours (key validity from gpg, kept in the browser), delete account,
   sign out.
