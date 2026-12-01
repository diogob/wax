import { after, before, describe, it } from "node:test";
import { expect } from "@std/expect";
import { serviceClient } from "../../supabase/functions/_glue/db.ts";
import {
  parseGistUrl,
  proofStatement,
  readSigner,
  type Signer,
  storeProof,
  verifyGistProof,
} from "../../supabase/functions/_domain/proofs.ts";
import { anonClient, createTestUser } from "../harness/clients.ts";
import { clearsign, createGpgKey, type GpgKey, killAgent } from "../harness/gpg.ts";
import { publishGpgKey } from "../harness/keys.ts";

const origin = "http://127.0.0.1:5173";
const keys: GpgKey[] = [];

before(async () => {
  keys.push(
    ...await Promise.all(Array.from({ length: 9 }, (_, index) => createGpgKey(`User${index}`))),
  );
});
after(async () => {
  await Promise.all(keys.map(killAgent));
});

// Each test publishes its own key (fingerprints are unique), so each takes one from the pool.
let next = 0;
async function publishedSigner(): Promise<{ key: GpgKey; userId: string; signer: Signer }> {
  const key = keys[next++]!;
  const { userId } = await publishGpgKey(key);
  return { key, userId, signer: await readSigner(serviceClient(), userId) };
}

// A gist as GitHub would return it.
function gist(owner: string | null, ...files: string[]) {
  return () => Promise.resolve({ owner, files });
}

describe("readSigner", () => {
  describe("when the user has no key", () => {
    it("fails with bad_request", async () => {
      const user = await createTestUser();

      const result = readSigner(serviceClient(), user.id);

      await expect(result).rejects.toMatchObject({ code: "bad_request" });
    });
  });
});

describe("proofStatement", () => {
  describe("when the GitHub login is invalid", () => {
    it("throws bad_request", async () => {
      const { signer } = await publishedSigner();

      const result = () => proofStatement(signer, origin, "-not-valid-");

      expect(result).toThrow("invalid GitHub");
    });
  });
});

describe("parseGistUrl", () => {
  describe("when given a gist link with the owner", () => {
    it("returns the gist id", () => {
      const url = "https://gist.github.com/alice-gh/0123abcd";

      const result = parseGistUrl(url);

      expect(result).toBe("0123abcd");
    });
  });

  describe("when given a bare gist id", () => {
    it("returns it", () => {
      const url = "0123abcd";

      const result = parseGistUrl(url);

      expect(result).toBe("0123abcd");
    });
  });

  describe("when given another site's link", () => {
    it("throws bad_request", () => {
      const url = "https://example.com/alice-gh/0123abcd";

      const result = () => parseGistUrl(url);

      expect(result).toThrow("not a gist link");
    });
  });
});

describe("verifyGistProof", () => {
  describe("when the gist owner posted the statement signed by the current key", () => {
    it("returns the proof for that GitHub login", async () => {
      const { key, signer } = await publishedSigner();
      const signed = await clearsign(key, proofStatement(signer, origin, "alice-gh"));

      const result = await verifyGistProof(signer, origin, "aa11", gist("alice-gh", signed));

      expect(result.statement.github).toBe("alice-gh");
    });
  });

  describe("when the gist owner's login differs only in case", () => {
    it("returns the proof", async () => {
      const { key, signer } = await publishedSigner();
      const signed = await clearsign(key, proofStatement(signer, origin, "alice-gh"));

      const result = await verifyGistProof(signer, origin, "aa11", gist("Alice-GH", signed));

      expect(result.gistId).toBe("aa11");
    });
  });

  describe("when another GitHub account posted the gist", () => {
    it("fails with bad_request", async () => {
      const { key, signer } = await publishedSigner();
      const signed = await clearsign(key, proofStatement(signer, origin, "alice-gh"));

      const result = verifyGistProof(signer, origin, "aa11", gist("mallory", signed));

      await expect(result).rejects.toThrow("posted by @alice-gh");
    });
  });

  describe("when the gist has two clearsigned blocks", () => {
    it("fails with bad_request", async () => {
      const { key, signer } = await publishedSigner();
      const signed = await clearsign(key, proofStatement(signer, origin, "alice-gh"));

      const result = verifyGistProof(signer, origin, "aa11", gist("alice-gh", signed, signed));

      await expect(result).rejects.toThrow("exactly one clearsigned proof");
    });
  });

  describe("when the statement is signed by another key", () => {
    it("fails with bad_request", async () => {
      const { signer } = await publishedSigner();
      const other = keys[next++]!;
      const signed = await clearsign(other, proofStatement(signer, origin, "alice-gh"));

      const result = verifyGistProof(signer, origin, "aa11", gist("alice-gh", signed));

      await expect(result).rejects.toThrow("signature is not valid");
    });
  });

  describe("when the statement is for another site", () => {
    it("fails with bad_request", async () => {
      const { key, signer } = await publishedSigner();
      const signed = await clearsign(
        key,
        proofStatement(signer, "https://evil.example", "alice-gh"),
      );

      const result = verifyGistProof(signer, origin, "aa11", gist("alice-gh", signed));

      await expect(result).rejects.toThrow("another site");
    });
  });
});

describe("storeProof", () => {
  describe("when given a verified proof", () => {
    it("shows it on the user's profile", async () => {
      const { key, userId, signer } = await publishedSigner();
      const signed = await clearsign(key, proofStatement(signer, origin, "alice-gh"));
      const proof = await verifyGistProof(signer, origin, "bb22", gist("alice-gh", signed));

      await storeProof(serviceClient(), userId, proof);
      const result = await anonClient().rpc("profile", { username: signer.username });

      expect(result.data?.proofs).toEqual([
        expect.objectContaining({ github: "alice-gh", gist_id: "bb22", stale: false }),
      ]);
    });
  });
});
