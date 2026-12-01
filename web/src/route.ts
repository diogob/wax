// Hash routing: #/path/parts. No state here: the app keeps the route (ui.tsx UiState).

function currentRoute(): string {
  return location.hash || "#/";
}

/** Calls `onChange` with the new route on every hash change. Returns the unsubscribe. */
function followRoute(onChange: (route: string) => void): () => void {
  const listener = () => {
    onChange(currentRoute());
    scrollTo(0, 0);
  };
  addEventListener("hashchange", listener);
  return () => removeEventListener("hashchange", listener);
}

function go(hash: string) {
  location.hash = hash;
}

export { currentRoute, followRoute, go };
