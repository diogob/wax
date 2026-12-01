// #/me: sign-up (publishing a key) until done, then the own profile and proofs.
import { currentKey, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { ProfileView, PublishKey } from "../ui.tsx";

// Sign-up (publishing a key), then the user's own profile.
function Me({ api }: { api: Api }) {
  const own = useSession().profile.value;
  if (!own?.keys) return <p>Loading…</p>;
  // After revoking their key, the user publishes a new one (signed by it alone).
  if (!currentKey(own.keys)) return <PublishKey api={api} again={own.keys.length > 0} />;
  return <ProfileView api={api} profile={own} own />;
}

export { Me };
