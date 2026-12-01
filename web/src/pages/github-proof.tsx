// #/me/github: add a GitHub proof.
import { callFunction } from "../call.ts";
import { go } from "../route.ts";
import { currentKey, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { clearsignCommand, CopyBox, useCall } from "../ui.tsx";
import { useState } from "preact/hooks";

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

export { GithubProof };
