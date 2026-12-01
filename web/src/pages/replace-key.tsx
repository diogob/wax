// #/settings/replace: replace the current key.
import { currentKey, useSession } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { PublishKey } from "../ui.tsx";

function ReplaceKey({ api }: { api: Api }) {
  const keys = useSession().profile.value?.keys;
  if (!keys) return <p>Loading…</p>;
  const key = currentKey(keys);
  if (!key) return <PublishKey api={api} again />;
  return <PublishKey api={api} replacing={key} />;
}

export { ReplaceKey };
