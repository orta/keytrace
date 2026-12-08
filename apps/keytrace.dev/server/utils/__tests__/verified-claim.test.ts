import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyClaim, type ClaimRecord } from "@keytrace/claims";

const SIGNER_DID = "did:plc:signersignersignersigner";
const ALICE = "did:plc:aliceaaaaaaaaaaaaaaaaaaa";
const MALLORY = "did:plc:malloryaaaaaaaaaaaaaaaaa";
const GIST = "https://gist.github.com/alice/abc123";

const keyPair = generateKeyPairSync("ec", { namedCurve: "P-256" });

vi.mock("../keys", () => ({
  getOrCreateTodaysKey: async () => keyPair,
  getTodaysKeyRef: async () => ({ uri: `at://${SIGNER_DID}/dev.keytrace.serverPublicKey/2026-01-01`, cid: "cid" }),
}));

import { buildVerifiedClaim } from "../verified-claim";

const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const url = String(input);
  if (url.startsWith("https://api.github.com/gists/")) {
    return Response.json({ owner: { login: "alice" }, files: { "keytrace.json": { content: `did: ${ALICE}` } } });
  }
  if (url.startsWith("https://plc.directory/")) {
    return Response.json({ id: SIGNER_DID, service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.example.com" }] });
  }
  if (url.startsWith("https://pds.example.com/")) {
    return Response.json({ value: { publicJwk: JSON.stringify(keyPair.publicKey.export({ format: "jwk" })) } });
  }
  throw new Error(`Unexpected fetch: ${url}`);
});

/** Verify the record the way a third party would if it turned up in `did`'s repo. */
function verifyInRepo(did: string, record: unknown) {
  // Round-trip through JSON, since that's how the record reaches the calling app
  const claim = JSON.parse(JSON.stringify(record)) as ClaimRecord;
  return verifyClaim({ did, uri: `at://${did}/dev.keytrace.claim/abc`, rkey: "abc", claim }, { trustedDids: new Set([SIGNER_DID]) });
}

describe("buildVerifiedClaim", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns a record that validates in the claimed DID's repo and nobody else's", async () => {
    const outcome = await buildVerifiedClaim(ALICE, GIST);
    if (!outcome.ok) throw new Error(outcome.message);

    expect(outcome.record).toMatchObject({ $type: "dev.keytrace.claim", type: "github", claimUri: GIST, identity: { subject: "alice" }, status: "verified" });
    expect(outcome.record.sigs.map((s) => s.kid)).toEqual(["attest:github", "status"]);

    expect((await verifyInRepo(ALICE, outcome.record)).verified).toBe(true);
    expect((await verifyInRepo(MALLORY, outcome.record)).verified).toBe(false);
  });

  it("stays valid when the calling app adds a comment", async () => {
    const outcome = await buildVerifiedClaim(ALICE, GIST);
    if (!outcome.ok) throw new Error(outcome.message);

    expect((await verifyInRepo(ALICE, { ...outcome.record, comment: "my work account" })).verified).toBe(true);
  });

  it("signs nothing when the proof names a different DID", async () => {
    const outcome = await buildVerifiedClaim(MALLORY, GIST);
    expect(outcome).toMatchObject({ ok: false, error: "VerificationFailed" });
    expect(outcome).not.toHaveProperty("record");
  });

  it("rejects URIs no provider handles", async () => {
    expect(await buildVerifiedClaim(ALICE, "not-a-claim")).toMatchObject({ ok: false, error: "UnsupportedClaimUri" });
  });
});
