// Stored messages are the clearsigned envelope the sender uploaded (docs/statements.md
// "## Message"). Its body is the message encrypted to both: that is what users download.

const BEGIN = "-----BEGIN PGP MESSAGE-----";
const END = "-----END PGP MESSAGE-----";

/** The encrypted body of a clearsigned envelope, without the clearsign dash-escapes. */
function innerMessage(signed: string): string | null {
  const lines = signed.replaceAll("\r\n", "\n").split("\n");
  const start = lines.indexOf(`- ${BEGIN}`);
  const end = lines.indexOf(`- ${END}`);
  if (start < 0 || end < start) return null;
  const body = lines.slice(start, end + 1).map((line) =>
    line.startsWith("- ") ? line.slice(2) : line
  );
  return `${body.join("\n")}\n`;
}

export { innerMessage };
