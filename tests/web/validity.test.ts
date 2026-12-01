import { after, before, describe, it } from "node:test";
import { expect } from "@std/expect";
import { parseValidity } from "../../web/src/validity.ts";
import {
  certifiedBy,
  createGpgKey,
  type GpgKey,
  importKey,
  killAgent,
  listKeys,
  lsignKey,
  setOwnertrust,
} from "../harness/gpg.ts";

let viewer: GpgKey;
let checked: GpgKey;
let introducer: GpgKey;
let introduced: GpgKey;
let stranger: GpgKey;

before(async () => {
  [viewer, checked, introducer, introduced, stranger] = await Promise.all([
    createGpgKey("Viewer"),
    createGpgKey("Checked"),
    createGpgKey("Introducer"),
    createGpgKey("Introduced"),
    createGpgKey("Stranger"),
  ]);
});
after(async () => {
  await Promise.all([viewer, checked, introducer, introduced, stranger].map(killAgent));
});

describe("parseValidity", () => {
  describe("when the listing has the viewer's own key", () => {
    it("rates it ultimate", async () => {
      const listing = await listKeys(viewer);

      const result = parseValidity(listing);

      expect(result?.[viewer.fingerprint]).toBe("ultimate");
    });
  });

  describe("when the viewer lsigned a key", () => {
    it("rates it full", async () => {
      await lsignKey(viewer, checked);
      const listing = await listKeys(viewer);

      const result = parseValidity(listing);

      expect(result?.[checked.fingerprint]).toBe("full");
    });
  });

  describe("when a key is certified only by a marginally trusted key", () => {
    it("rates it marginal", async () => {
      await lsignKey(viewer, introducer);
      await setOwnertrust(viewer, introducer, 4);
      await importKey(viewer, await certifiedBy(introduced, introducer));
      const listing = await listKeys(viewer);

      const result = parseValidity(listing);

      expect(result?.[introduced.fingerprint]).toBe("marginal");
    });
  });

  describe("when a key is only imported", () => {
    it("leaves it out (unknown)", async () => {
      await importKey(viewer, stranger.publicKey);
      const listing = await listKeys(viewer);

      const result = parseValidity(listing);

      expect(result).not.toHaveProperty(stranger.fingerprint);
    });
  });

  describe("when the file was written by PowerShell (UTF-16, read as UTF-8)", () => {
    it("reads it like the original", async () => {
      const listing = await listKeys(viewer);
      const utf16 = new Uint8Array([
        0xff,
        0xfe,
        ...[...listing].flatMap((char) => [char.charCodeAt(0), 0]),
      ]);

      const result = parseValidity(new TextDecoder().decode(utf16));

      expect(result).toEqual(parseValidity(listing));
    });
  });

  describe("when the text isn't a colon listing", () => {
    it("returns undefined", () => {
      const text =
        "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmDMEZ\n-----END PGP PUBLIC KEY BLOCK-----";

      const result = parseValidity(text);

      expect(result).toBeUndefined();
    });
  });
});
