// #/u/:name: anyone's profile, signed in or not.
import { fromRpc } from "../call.ts";
import type { Profile } from "../session.tsx";
import type { Api } from "../supabase.ts";
import { ProfileView, useCall } from "../ui.tsx";
import { useEffect, useState } from "preact/hooks";

// Anyone's profile, signed in or not.
function ProfilePage({ api, name }: { api: Api; name: string }) {
  const [loaded, setLoaded] = useState<Profile | null>(null);
  const { run, error } = useCall();
  useEffect(() => {
    run(async () => fromRpc(await api.rpc("profile", { username: name })), setLoaded);
  }, [name]);
  if (error) return error;
  if (!loaded) return <p>Loading…</p>;
  if (!loaded.username) return <p>No user @{name}.</p>;
  return <ProfileView api={api} profile={loaded} />;
}

export { ProfilePage };
