import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../supabase/functions/_glue/db.types.ts";

type Api = SupabaseClient<Database, "api">;

type Config = { supabaseUrl: string; supabasePublishableKey: string };

// The client lives on globalThis, the one place meant for state shared across the page, so this
// module stays stateless. The promise is stored, not the client, so concurrent first calls share it.
declare global {
  var waxApi: Promise<Api> | undefined;
}

/** Loads ./config.json (deployed next to index.html) and creates the client. */
async function connect(): Promise<Api> {
  const res = await fetch("./config.json");
  if (!res.ok) throw new Error(`config.json: ${res.status}`);
  const config: Config = await res.json();

  return createClient<Database, "api">(config.supabaseUrl, config.supabasePublishableKey, {
    db: { schema: "api" },
    auth: { flowType: "pkce" },
  });
}

/** The page's Supabase client: created on the first call, the same one afterwards. */
function api(): Promise<Api> {
  globalThis.waxApi ??= connect();
  return globalThis.waxApi;
}

export { api };
export type { Api };
