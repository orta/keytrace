import type { PublicKey } from "openpgp";
import type { AccessContext, ServiceProvider } from "./types.js";

/**
 * PGP Key service provider
 *
 * Users prove ownership of a PGP key by clearsigning a proof message
 * containing their DID and fingerprint, then hosting it at a URL.
 * The claim URI format is: pgp:https://...
 *
 * Supported proof hosting:
 * - GitHub Gists (fetches via API)
 * - Tangled Strings (fetches raw content)
 * - Any other HTTPS URL (fetches as plain text)
 *
 * Finding the DID in the document isn't proof of anything, since anybody can type out someone
 * else's fingerprint. `verifyAccess` checks the signature against the key with that fingerprint,
 * taken from a keyserver or from a public key block in the same document.
 */

/** Keyservers tried in order. They are only lookups: the key has to match the fingerprint. */
const KEYSERVERS = [
  (fingerprint: string) => `https://keys.openpgp.org/vks/v1/by-fingerprint/${fingerprint.toUpperCase()}`,
  (fingerprint: string) => `https://keyserver.ubuntu.com/pks/lookup?op=get&options=mr&search=0x${fingerprint}`,
];

/** Armored blocks past this size are ignored, so a huge document can't tie up the parser */
const MAX_BLOCK_LENGTH = 1_000_000;

/** Find `begin`...`end` blocks. Not a regex: unclosed blocks would make one quadratic. */
function findBlocks(text: string, begin: string, end: string): string[] {
  const blocks: string[] = [];
  let start = text.indexOf(begin);
  while (start !== -1) {
    const stop = text.indexOf(end, start);
    if (stop === -1) break;
    const block = text.slice(start, stop + end.length);
    if (block.length <= MAX_BLOCK_LENGTH) blocks.push(block);
    start = text.indexOf(begin, stop);
  }
  return blocks;
}

function findPublicKeyBlock(text: string): string | undefined {
  return findBlocks(text, "-----BEGIN PGP PUBLIC KEY BLOCK-----", "-----END PGP PUBLIC KEY BLOCK-----")[0];
}

/** The signed message mentioning `did`, as a document can hold one for each of several accounts */
function findSignedMessage(data: unknown, did = ""): string | undefined {
  const messages = findBlocks(proofText(data), "-----BEGIN PGP SIGNED MESSAGE-----", "-----END PGP SIGNATURE-----");
  return messages.find((message) => message.includes(did)) ?? messages[0];
}

/** The proof document as text, joining the files when it's a gist */
function proofText(data: unknown): string {
  if (typeof data === "string") return data;
  const files = (data as { files?: Record<string, { content?: string } | null> } | null)?.files ?? {};
  return Object.values(files)
    .map((file) => file?.content ?? "")
    .join("\n");
}

/** Read the values of every `name: value` line in the proof message */
function readField(message: string, name: string): string[] {
  return message
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${name}:`))
    .map((line) => line.slice(name.length + 1).trim());
}

/** A full fingerprint: 40 hex characters, or 64 for v6 keys. Short key IDs can be forged. */
function readFingerprint(message: string): string | undefined {
  const fingerprint = readField(message, "fingerprint")[0]?.replace(/\s+/g, "").toLowerCase();
  return fingerprint && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(fingerprint) ? fingerprint : undefined;
}

/**
 * Check `signedMessage` was signed by the key with this fingerprint, and that what was signed is a
 * keytrace proof for `did`. Returns `null` when it was, otherwise the reason it wasn't.
 */
async function checkSignature(signedMessage: string, key: PublicKey, fingerprint: string, did: string): Promise<string | null> {
  const openpgp = await import("openpgp");
  const message = await openpgp.readCleartextMessage({ cleartextMessage: signedMessage });
  const { data, signatures } = await openpgp.verify({ message, verificationKeys: key });

  // Only trust text from `data`, which is exactly what the signature covers
  if (!readField(data, "did").includes(did)) return `The signed message has no "did: ${did}" line`;
  if (readFingerprint(data) !== fingerprint) return "The signed message is for a different fingerprint";

  for (const signature of signatures) {
    // Listing the fingerprint isn't enough, as anyone can attach somebody else's subkey to their
    // own key. Either it's the primary key, which vouches for its subkeys, or it's the subkey
    // which made this signature.
    const signers = key.getKeys(signature.keyID);
    const isClaimedKey = key.getFingerprint() === fingerprint || (signers.length === 1 && signers[0]!.getFingerprint() === fingerprint);
    if (isClaimedKey && (await signature.verified.catch(() => false))) return null;
  }
  return "The signature was not made by a valid key with this fingerprint";
}

const pgp: ServiceProvider = {
  id: "pgp",
  name: "PGP Key",
  homepage: "https://www.openpgp.org",

  // Match pgp: prefixed URLs
  reUri: /^pgp:(https:\/\/.+)$/,

  isAmbiguous: false,

  ui: {
    description: "Prove ownership of a PGP key",
    icon: "shield",
    inputLabel: "Proof URL",
    inputPlaceholder: "https://gist.github.com/username/abc123...",
    instructions: [
      "Install [GPG tools](https://gist.github.com/jfrobbins/5c2dbceb81c33afc5b0bcbe0d3343692#1-installing-gpg)",
      "Enter your PGP fingerprint to set up the proof (run `gpg --fingerprint` to find it)",
      "Copy the proof text and save it to a file (e.g. `proof.txt`)",
      "Clearsign the file with your PGP key: `gpg --clearsign proof.txt`",
      "Add your public key to the end, so the signature can be checked: `gpg --armor --export YOUR_FINGERPRINT >> proof.txt.asc`",
      "Host the signed output (`proof.txt.asc`) at a public URL — a [GitHub Gist](https://gist.github.com) or [Tangled String](https://tangled.org/strings/new) works well",
      "Paste the URL below",
    ],
    proofTemplate: "Verifying my PGP key on keytrace\n\ndid: {did}\nfingerprint: {fingerprint}",
    extraInputs: [
      {
        key: "fingerprint",
        label: "PGP Fingerprint",
        placeholder: "AB12 CD34 EF56 7890 1234  5678 9ABC DEF0 1234 5678",
        pattern: "^ *(?:[A-Fa-f0-9] *){40}(?:(?:[A-Fa-f0-9] *){24})?$",
        patternError: "Enter the full PGP fingerprint (40 hex characters, or 64 for v6 keys)",
      },
    ],
  },

  processURI(uri, match) {
    const [, proofUrl] = match;

    // Detect hosting platform to choose fetch strategy
    const gistMatch = proofUrl.match(/^https:\/\/gist\.github\.com\/([^/]+)\/([a-f0-9]+)\/?$/);
    const tangledMatch = proofUrl.match(/^https:\/\/tangled\.org\/strings\/([^/]+)\/([a-z0-9]+)\/?$/);

    if (gistMatch) {
      const [, , gistId] = gistMatch;
      return {
        profile: {
          display: "PGP Key",
          uri: proofUrl,
        },
        proof: {
          request: {
            uri: `https://api.github.com/gists/${gistId}`,
            fetcher: "http",
            format: "json",
            options: {
              headers: { Accept: "application/vnd.github.v3+json" },
            },
          },
          target: [{ path: ["files", "*", "content"], relation: "contains", format: "text" }],
        },
      };
    }

    if (tangledMatch) {
      const [, username, stringId] = tangledMatch;
      return {
        profile: {
          display: "PGP Key",
          uri: proofUrl,
        },
        proof: {
          request: {
            uri: `https://tangled.org/strings/${username}/${stringId}/raw`,
            fetcher: "http",
            format: "text",
          },
          target: [{ path: [], relation: "contains", format: "text" }],
        },
      };
    }

    // Generic URL: fetch as plain text
    return {
      profile: {
        display: "PGP Key",
        uri: proofUrl,
      },
      proof: {
        request: {
          uri: proofUrl,
          fetcher: "http",
          format: "text",
        },
        target: [{ path: [], relation: "contains", format: "text" }],
      },
    };
  },

  postprocess(data, match, did) {
    const [, proofUrl] = match;

    const fingerprint = readFingerprint(findSignedMessage(data, did) ?? "");

    const result: {
      subject?: string;
      avatarUrl?: string;
      profileUrl?: string;
      displayName?: string;
    } = {
      subject: fingerprint,
      profileUrl: proofUrl,
      displayName: "PGP Key",
    };

    // Extract avatar from GitHub gists
    const gistMatch = proofUrl.match(/^https:\/\/gist\.github\.com\/([^/]+)\//);
    if (gistMatch && data && typeof data === "object") {
      const gist = data as { owner?: { avatar_url?: string; login?: string } };
      if (gist.owner?.avatar_url) {
        result.avatarUrl = gist.owner.avatar_url;
      }
    }

    // Extract username from Tangled strings
    const tangledMatch = proofUrl.match(/^https:\/\/tangled\.org\/strings\/([^/]+)\//);
    if (tangledMatch) {
      result.displayName = `PGP Key (${tangledMatch[1]})`;
    }

    return result;
  },

  async verifyAccess(ctx: AccessContext): Promise<string | null> {
    const signedMessage = findSignedMessage(ctx.data, ctx.did);
    if (!signedMessage) {
      return "The proof isn't signed. Run `gpg --clearsign proof.txt`, and link to the raw text of the result rather than a web page showing it";
    }
    const fingerprint = ctx.identity.subject;
    if (!fingerprint) {
      return "The signed message needs a `fingerprint:` line with the full fingerprint of your key";
    }

    const { readKeys } = await import("openpgp");
    let reason: string | null = null;

    // Keyservers go first because they know about revocations, which a copy in the proof may not
    const sources = [...KEYSERVERS.map((url) => () => ctx.fetch({ uri: url(fingerprint), fetcher: "http", format: "text" })), async () => proofText(ctx.data)];
    for (const source of sources) {
      try {
        const armoredKeys = findPublicKeyBlock(String(await source()));
        if (!armoredKeys) continue;
        // Keyservers also return other people's keys which list this fingerprint as a subkey
        for (const key of await readKeys({ armoredKeys })) {
          if (key.getFingerprint() === fingerprint && (await key.isRevoked())) return "This PGP key has been revoked";
          reason = await checkSignature(signedMessage, key, fingerprint, ctx.did);
          if (!reason) return null;
        }
      } catch (err) {
        // A keyserver without the key (or a key it has stripped down) shouldn't stop the others
        console.log(`[runner] PGP key source failed: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }

    return (
      reason ?? "Could not find your public key. Add it to the end of the proof with `gpg --armor --export YOUR_FINGERPRINT >> proof.txt.asc`, or upload it to keys.openpgp.org"
    );
  },

  getProofText(did) {
    return `Verifying my PGP key on keytrace\n\ndid: ${did}\nfingerprint: {fingerprint}`;
  },

  getProofLocation() {
    return "Host the clearsigned proof at a public URL (e.g. a GitHub Gist)";
  },

  tests: [
    { uri: "pgp:https://gist.github.com/alice/abc123def456", shouldMatch: true },
    { uri: "pgp:https://example.com/proof.txt", shouldMatch: true },
    { uri: "pgp:https://tangled.org/strings/alice/abc123", shouldMatch: true },
    { uri: "https://gist.github.com/alice/abc123", shouldMatch: false },
    { uri: "pgp:http://example.com/proof.txt", shouldMatch: false },
  ],
};

export default pgp;
