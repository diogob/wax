// Listens to a private Realtime channel as a signed-in test client.
import type { Api } from "../../web/src/supabase.ts";

type Listener = {
  // Resolves true at the next `changed` event, false after `ms` without one.
  changed: (ms?: number) => Promise<boolean>;
  close: () => Promise<void>;
};

/** Subscribes to `topic`; fails if Realtime refuses it (the policy said no). */
async function listen(client: Api, topic: string): Promise<Listener> {
  await client.realtime.setAuth();
  let pending: ((value: boolean) => void) | null = null;
  let seen = 0;
  const channel = client.channel(topic, { config: { private: true } })
    .on("broadcast", { event: "changed" }, () => {
      seen++;
      pending?.(true);
    });
  await new Promise<void>((resolve, reject) => {
    channel.subscribe((status, err) => {
      if (status === "SUBSCRIBED") resolve();
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(err ?? new Error(status));
    });
  });
  const changed = (ms = 3000) => {
    if (seen > 0) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      pending = (value) => (clearTimeout(timer), resolve(value));
    });
  };
  const close = async () => {
    await client.removeChannel(channel);
  };
  return { changed, close };
}

export { listen };
export type { Listener };
