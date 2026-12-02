// #/: what Wax is, and search.
import type { Database } from "../../../supabase/functions/_glue/db.types.ts";
import { fromRpc } from "../call.ts";
import { useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { Handle, summary, useCall, WaxSeal } from "../ui.tsx";
import { useEffect, useRef, useState } from "preact/hooks";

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
      <h1 class="brand">
        <WaxSeal />
        <span>Wax</span>
      </h1>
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

export { Home };
