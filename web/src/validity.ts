// How valid the viewer's gpg considers each key: imported from `gpg --list-keys --with-colons`,
// kept in this browser only (localStorage), never sent to Wax. Colours the seals (docs/ui.md).
import { signal } from "@preact/signals";

type Validity = "unknown" | "marginal" | "full" | "ultimate";

const STORAGE_KEY = "wax.validity";

// gpg's validity letters (doc/DETAILS, field 2). Everything else (unknown, never, expired,
// revoked, invalid…) is "unknown": the default red.
const levels: Record<string, Validity> = { m: "marginal", f: "full", u: "ultimate" };

// Fingerprint → level, only for keys above unknown.
const validity = signal<Record<string, Validity>>(load());

function load(): Record<string, Validity> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function validityOf(fingerprint: string | null | undefined): Validity {
  return (fingerprint && validity.value[fingerprint]) || "unknown";
}

/** Reads a colon listing; each `pub` record's validity, keyed by the `fpr` record after it. */
function parseValidity(text: string): Record<string, Validity> | undefined {
  // PowerShell's `>` writes UTF-16; the listing is ASCII, so dropping the NULs recovers it.
  const lines = text.replaceAll("\0", "").split(/\r?\n/).map((line) => line.split(":"));
  if (!lines.some((fields) => fields[0] === "pub")) return undefined;
  const entries = lines.flatMap((fields, index) => {
    const next = lines[index + 1];
    const level = levels[fields[1] ?? ""];
    if (fields[0] !== "pub" || next?.[0] !== "fpr" || !level) return [];
    return [[next[9]!, level] as const];
  });
  return Object.fromEntries(entries);
}

/** Replaces the stored levels; returns an error message if the text isn't a colon listing. */
function importValidity(text: string): string | undefined {
  const parsed = parseValidity(text);
  if (!parsed) return "That doesn't look like gpg --list-keys --with-colons output.";
  setValidity(parsed);
}

function setValidity(next: Record<string, Validity>) {
  validity.value = next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}

function clearValidity() {
  validity.value = {};
  localStorage.removeItem(STORAGE_KEY);
}

export { clearValidity, importValidity, parseValidity, validity, validityOf };
export type { Validity };
