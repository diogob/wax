// How valid the viewer's gpg considers each key: imported from `gpg --list-keys --with-colons`,
// kept in this browser only (localStorage), never sent to Wax. Colours the seals (docs/ui.md).
// No state here: the app keeps the levels (ui.tsx UiState).

type Validity = "unknown" | "marginal" | "full" | "ultimate";

// Fingerprint → level, only for keys above unknown.
type Levels = Record<string, Validity>;

const STORAGE_KEY = "wax.validity";

// gpg's validity letters (doc/DETAILS, field 2). Everything else (unknown, never, expired,
// revoked, invalid…) is "unknown": the default red.
const letters: Record<string, Validity> = { m: "marginal", f: "full", u: "ultimate" };

function loadValidity(): Levels {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** Stores the levels in this browser; an empty list removes them. */
function saveValidity(levels: Levels) {
  if (Object.keys(levels).length === 0) return localStorage.removeItem(STORAGE_KEY);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(levels));
}

function validityOf(levels: Levels, fingerprint: string | null | undefined): Validity {
  return (fingerprint && levels[fingerprint]) || "unknown";
}

/** Reads a colon listing; each `pub` record's validity, keyed by the `fpr` record after it. */
function parseValidity(text: string): Levels | undefined {
  // PowerShell's `>` writes UTF-16; the listing is ASCII, so dropping the NULs recovers it.
  const lines = text.replaceAll("\0", "").split(/\r?\n/).map((line) => line.split(":"));
  if (!lines.some((fields) => fields[0] === "pub")) return undefined;
  const entries = lines.flatMap((fields, index) => {
    const next = lines[index + 1];
    const level = letters[fields[1] ?? ""];
    if (fields[0] !== "pub" || next?.[0] !== "fpr" || !level) return [];
    return [[next[9]!, level] as const];
  });
  return Object.fromEntries(entries);
}

export { loadValidity, parseValidity, saveValidity, validityOf };
export type { Levels, Validity };
