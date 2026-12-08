import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as openpgp from "openpgp";
import { createClaim, verifyClaim } from "../../src/claim.js";
import { ClaimStatus } from "../../src/types.js";
import pgp from "../../src/serviceProviders/pgp.js";

const DID = "did:plc:aliceaaaaaaaaaaaaaaaaaaa";
const PROOF_URL = "https://example.com/proof.txt.asc";

type Key = openpgp.PrivateKey;

let alice: Key;
let mallory: Key;

/** What each URL serves. Anything missing is a 404, like a keyserver which doesn't have the key. */
let served: Record<string, string>;

const newKey = async (name: string) => (await openpgp.generateKey({ userIDs: [{ name }], format: "object" })).privateKey;
const proofFor = (fingerprint: string, did = DID) => `Verifying my PGP key on keytrace\n\ndid: ${did}\nfingerprint: ${fingerprint}`;
const sign = async (text: string, signingKeys: Key) => openpgp.sign({ message: await openpgp.createCleartextMessage({ text }), signingKeys });

function publish(fingerprint: string, armoredKey: string) {
  served[`https://keys.openpgp.org/vks/v1/by-fingerprint/${fingerprint.toUpperCase()}`] = armoredKey;
}

async function verify(proof: string, did = DID) {
  served[PROOF_URL] = proof;
  return verifyClaim(createClaim(`pgp:${PROOF_URL}`, did));
}

describe("pgp provider", () => {
  beforeAll(async () => {
    [alice, mallory] = await Promise.all([newKey("alice"), newKey("mallory")]);
  });

  beforeEach(() => {
    served = {};
    vi.stubGlobal("fetch", async (url: string) => (url in served ? new Response(served[url]) : new Response("", { status: 404 })));
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("accepts a signed proof when the key is on a keyserver", async () => {
    publish(alice.getFingerprint(), alice.toPublic().armor());
    const result = await verify(await sign(proofFor(alice.getFingerprint()), alice));
    expect(result.errors).toEqual([]);
    expect(result.status).toBe(ClaimStatus.VERIFIED);
    expect(result.identity?.subject).toBe(alice.getFingerprint());
  });

  it("accepts a signed proof with the public key added to the end", async () => {
    const result = await verify(`${await sign(proofFor(alice.getFingerprint()), alice)}\n${alice.toPublic().armor()}`);
    expect(result.status).toBe(ClaimStatus.VERIFIED);
  });

  it("accepts one key linked to several accounts, in one message or several", async () => {
    const other = "did:plc:someoneelseaaaaaaaaaaaaa";
    const key = alice.toPublic().armor();
    const together = await sign(`did: ${other}\ndid: ${DID}\nfingerprint: ${alice.getFingerprint()}`, alice);
    expect((await verify(`${together}\n${key}`)).status).toBe(ClaimStatus.VERIFIED);

    const separate = [await sign(proofFor(alice.getFingerprint(), other), alice), await sign(proofFor(alice.getFingerprint()), alice)];
    expect((await verify(`${separate.join("\n")}\n${key}`)).status).toBe(ClaimStatus.VERIFIED);
  });

  it("rejects an unsigned document naming somebody else's fingerprint", async () => {
    publish(alice.getFingerprint(), alice.toPublic().armor());
    const result = await verify(proofFor(alice.getFingerprint()));
    expect(result.status).toBe(ClaimStatus.FAILED);
    expect(result.errors.join()).toContain("isn't signed");
  });

  it("rejects somebody else's fingerprint signed with the wrong key", async () => {
    publish(alice.getFingerprint(), alice.toPublic().armor());
    const result = await verify(`${await sign(proofFor(alice.getFingerprint()), mallory)}\n${mallory.toPublic().armor()}`);
    expect(result.status).toBe(ClaimStatus.FAILED);
  });

  it("rejects somebody else's subkey attached to the signer's own key", async () => {
    const stolen = alice.toPublic().subkeys[0]!;
    const franken = mallory.toPublic();
    franken.subkeys.push(stolen);
    const armored = franken.armor();
    expect((await openpgp.readKey({ armoredKey: armored })).subkeys.map((k) => k.getFingerprint())).toContain(stolen.getFingerprint());

    const result = await verify(`${await sign(proofFor(stolen.getFingerprint()), mallory)}\n${armored}`);
    expect(result.status).toBe(ClaimStatus.FAILED);
  });

  it("rejects a tampered message", async () => {
    const signed = await sign(proofFor(alice.getFingerprint(), "did:plc:someoneelseaaaaaaaaaaaaa"), alice);
    const result = await verify(`${signed.replace("did:plc:someoneelseaaaaaaaaaaaaa", DID)}\n${alice.toPublic().armor()}`);
    expect(result.status).toBe(ClaimStatus.FAILED);
  });

  it("rejects a DID which is only outside the signed part, or only mentioned in passing", async () => {
    const key = alice.toPublic().armor();
    const otherDid = await sign(proofFor(alice.getFingerprint(), "did:plc:someoneelseaaaaaaaaaaaaa"), alice);
    expect((await verify(`did: ${DID}\n${otherDid}\n${key}`)).status).toBe(ClaimStatus.FAILED);

    const mention = await sign(`I don't trust ${DID}\nfingerprint: ${alice.getFingerprint()}`, alice);
    expect((await verify(`${mention}\n${key}`)).status).toBe(ClaimStatus.FAILED);
  });

  it("rejects a key the keyserver says is revoked, even if the proof has an older copy", async () => {
    const { publicKey: revoked } = await openpgp.revokeKey({ key: alice, format: "object" });
    publish(alice.getFingerprint(), revoked.armor());
    const result = await verify(`${await sign(proofFor(alice.getFingerprint()), alice)}\n${alice.toPublic().armor()}`);
    expect(result.status).toBe(ClaimStatus.FAILED);
    expect(result.errors.join()).toContain("revoked");
  });

  it("rejects short key IDs", async () => {
    const result = await verify(`${await sign(proofFor(alice.getFingerprint().slice(-16)), alice)}\n${alice.toPublic().armor()}`);
    expect(result.status).toBe(ClaimStatus.FAILED);

    const pattern = new RegExp(pgp.ui.extraInputs![0]!.pattern!);
    expect(pattern.test("AB12 CD34 EF56 7890 1234  5678 9ABC DEF0 1234 5678")).toBe(true);
    expect(pattern.test("a".repeat(64))).toBe(true);
    expect(pattern.test("1234 5678 9ABC DEF0")).toBe(false);
  });

  it("says how to fix a missing public key", async () => {
    const result = await verify(await sign(proofFor(alice.getFingerprint()), alice));
    expect(result.status).toBe(ClaimStatus.FAILED);
    expect(result.errors.join()).toContain("gpg --armor --export");
  });
});
