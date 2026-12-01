// Real gpg keys for tests: each key lives in its own temporary GNUPGHOME.
// /tmp keeps the agent socket path short (macOS temp dirs are too long for it).

type GpgKey = {
  home: string;
  fingerprint: string;
  publicKey: string; // armored
};

async function gpg(home: string, args: string[], stdin?: string): Promise<string> {
  const cmd = new Deno.Command("gpg", {
    args: [
      "--homedir",
      home,
      "--batch",
      "--pinentry-mode",
      "loopback",
      "--passphrase",
      "",
      ...args,
    ],
    stdin: stdin === undefined ? "null" : "piped",
    stdout: "piped",
    stderr: "piped",
  });
  const child = cmd.spawn();
  if (stdin !== undefined) {
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(stdin));
    await writer.close();
  }
  const { code, stdout, stderr } = await child.output();
  if (code !== 0) {
    throw new Error(`gpg ${args.join(" ")} failed:\n${new TextDecoder().decode(stderr)}`);
  }
  return new TextDecoder().decode(stdout);
}

async function createGpgKey(
  name = "Wax Test",
  { encrypt = true }: { encrypt?: boolean } = {},
): Promise<GpgKey> {
  const home = await Deno.makeTempDir({ dir: "/tmp", prefix: "wax-gpg-" });
  await gpg(home, [
    "--quick-gen-key",
    `${name} <${crypto.randomUUID()}@wax.test>`,
    "ed25519",
    "sign",
    "never",
  ]);
  const colons = await gpg(home, ["--with-colons", "--list-keys"]);
  const fingerprint = colons.split("\n").find((line) => line.startsWith("fpr:"))!.split(":")[9]!;
  if (encrypt) await gpg(home, ["--quick-add-key", fingerprint, "cv25519", "encr", "never"]);
  const publicKey = await gpg(home, ["--armor", "--export", fingerprint]);
  return { home, fingerprint, publicKey };
}

// Same as the command shown to users: printf '%s\n' "<statement>" | gpg --clearsign
function clearsign(key: GpgKey, text: string): Promise<string> {
  return gpg(key.home, ["--clearsign"], `${text}\n`);
}

// Replacing a key, as shown to users: gpg --clearsign -u NEW -u CURRENT, with both secret
// keys in one keyring (`second`'s is imported into `first`'s).
async function clearsignWithBoth(first: GpgKey, second: GpgKey, text: string): Promise<string> {
  await gpg(first.home, ["--import"], await exportSecretKey(second));
  return gpg(
    first.home,
    ["--clearsign", "-u", first.fingerprint, "-u", second.fingerprint],
    `${text}\n`,
  );
}

// `key`'s public key with a certification by `signer` (a third-party signature).
async function certifiedBy(key: GpgKey, signer: GpgKey): Promise<string> {
  await gpg(signer.home, ["--import"], key.publicKey);
  await gpg(signer.home, ["--quick-sign-key", key.fingerprint]);
  return gpg(signer.home, ["--armor", "--export", key.fingerprint]);
}

// Key IDs of everyone who signed the user IDs of an armored key, as gpg sees it after import.
async function certifiers(armored: string): Promise<string[]> {
  const home = await Deno.makeTempDir({ dir: "/tmp", prefix: "wax-gpg-" });
  await gpg(home, ["--import"], armored);
  const colons = await gpg(home, ["--with-colons", "--list-sigs"]);
  return colons.split("\n").filter((line) => line.startsWith("sig:")).map((line) =>
    line.split(":")[4]!
  );
}

// The revocation certificate gpg pre-generates for every new key (what users paste if they
// lost the key): openpgp-revocs.d/<FPR>.rev, armor line prefixed with ":".
function revocationCertificate(key: GpgKey): Promise<string> {
  return Deno.readTextFile(`${key.home}/openpgp-revocs.d/${key.fingerprint}.rev`);
}

// gpg's validity for an armored key after importing it into a fresh keyring: "r" if revoked.
async function importedValidity(armored: string): Promise<string> {
  const home = await Deno.makeTempDir({ dir: "/tmp", prefix: "wax-gpg-" });
  await gpg(home, ["--import"], armored);
  const colons = await gpg(home, ["--with-colons", "--list-keys"]);
  return colons.split("\n").find((line) => line.startsWith("pub:"))!.split(":")[1]!;
}

// Imports `key` into `viewer`'s keyring and certifies it locally, as users mark a key they checked
// (gpg --lsign-key): it becomes fully valid for `viewer`.
async function lsignKey(viewer: GpgKey, key: GpgKey): Promise<void> {
  await importKey(viewer, key.publicKey);
  await gpg(viewer.home, ["--quick-lsign-key", key.fingerprint]);
}

async function importKey(viewer: GpgKey, armored: string): Promise<void> {
  await gpg(viewer.home, ["--import"], armored);
}

// Sets `viewer`'s ownertrust in `key` (gpg --import-ownertrust levels: 4 marginal, 5 full).
async function setOwnertrust(viewer: GpgKey, key: GpgKey, level: 4 | 5): Promise<void> {
  await gpg(viewer.home, ["--import-ownertrust"], `${key.fingerprint}:${level}:\n`);
}

// The listing users import for seal colours: gpg --list-keys --with-colons > wax-key-validity.txt
function listKeys(viewer: GpgKey): Promise<string> {
  return gpg(viewer.home, ["--list-keys", "--with-colons"]);
}

// `key`'s public key with `count` more user IDs.
async function withExtraUserIds(key: GpgKey, count: number): Promise<string> {
  for (let index = 0; index < count; index++) {
    await gpg(key.home, [
      "--quick-add-uid",
      key.fingerprint,
      `Extra ${index} <x${index}@wax.test>`,
    ]);
  }
  return gpg(key.home, ["--armor", "--export", key.fingerprint]);
}

// Inner part of a Wax message: gpg --sign --encrypt -r <each recipient> --armor
async function signEncrypt(
  sender: GpgKey,
  recipients: GpgKey[],
  text: string,
): Promise<string> {
  for (const recipient of recipients) {
    if (recipient !== sender) await gpg(sender.home, ["--import"], recipient.publicKey);
  }
  const recipientArgs = recipients.flatMap((recipient) => ["-r", recipient.fingerprint]);
  return (await gpg(sender.home, [
    "--trust-model",
    "always",
    "--sign",
    "--encrypt",
    "--armor",
    ...recipientArgs,
  ], text)).trimEnd();
}

// Runs a command shown to users, as `key`'s owner: in a fresh directory holding `files`, with
// `key`'s keyring and `typed` on stdin. Returns the contents of the file named `output`.
async function runUserCommand(
  key: GpgKey,
  command: string,
  { files = {}, typed = "", output }: {
    files?: Record<string, string>;
    typed?: string;
    output: string;
  },
): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "wax-cmd-" });
  await Promise.all(
    Object.entries(files).map(([name, content]) => Deno.writeTextFile(`${dir}/${name}`, content)),
  );
  const child = new Deno.Command("bash", {
    args: ["-c", command],
    cwd: dir,
    env: { GNUPGHOME: key.home },
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(typed));
  await writer.close();
  const { code, stderr } = await child.output();
  if (code !== 0) throw new Error(`${command} failed:\n${new TextDecoder().decode(stderr)}`);
  const result = await Deno.readTextFile(`${dir}/${output}`);
  await Deno.remove(dir, { recursive: true });
  return result;
}

// As shown to recipients: gpg --decrypt <file> (the sender's key imported beforehand).
function decrypt(key: GpgKey, armored: string): Promise<string> {
  return gpg(key.home, ["--decrypt"], armored);
}

function exportSecretKey(key: GpgKey): Promise<string> {
  return gpg(key.home, ["--armor", "--export-secret-keys", key.fingerprint]);
}

async function killAgent(key: GpgKey): Promise<void> {
  await new Deno.Command("gpgconf", { args: ["--homedir", key.home, "--kill", "gpg-agent"] })
    .output();
}

export {
  certifiedBy,
  certifiers,
  clearsign,
  clearsignWithBoth,
  createGpgKey,
  decrypt,
  exportSecretKey,
  importedValidity,
  importKey,
  killAgent,
  listKeys,
  lsignKey,
  revocationCertificate,
  runUserCommand,
  setOwnertrust,
  signEncrypt,
  withExtraUserIds,
};
export type { GpgKey };
