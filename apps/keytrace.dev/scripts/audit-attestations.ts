#!/usr/bin/env npx tsx
/**
 * Look for claims whose signature came from the old POST /api/attest, which signed any type and
 * subject without checking a proof. Read-only: it fetches public data and writes nothing.
 *
 * Usage: npx tsx scripts/audit-attestations.ts
 * Set GITHUB_TOKEN to avoid GitHub's 60 requests/hour limit when re-checking gists.
 *
 * Every claim signed by keytrace lands in one of these:
 *   ok       - the signed payload covers claimUri, which /api/attest never did
 *   forged   - new-style payload without claimUri, which only /api/attest could produce. Versions of
 *              @keytrace/claims up to 1.5.0 accept these
 *   legacy   - signed before 2026-02-23, when both endpoints signed the same fields. The signature
 *              can't settle it, so the proof is fetched again and compared with the record
 */

import { resolveTrustedSignerDids, verifyClaim as verifySignature, getPrimarySig, type ClaimRecord } from "@keytrace/claims";
import { createClaim, verifyClaim as verifyProof, ClaimStatus, resolvePds } from "@keytrace/runner";

const RELAY = "https://relay1.us-east.bsky.network";
const COLLECTION = "dev.keytrace.claim";
const CONCURRENCY = 8;

interface Finding {
  uri: string;
  summary: string;
  detail?: string;
}

const found = {
  ok: [] as Finding[],
  forged: [] as Finding[],
  rawAttest: [] as Finding[],
  legacyConfirmed: [] as Finding[],
  legacyUnconfirmed: [] as Finding[],
  invalid: [] as Finding[],
  unchecked: [] as Finding[],
};

// The runner logs every fetch, which would bury the report
const print = console.log;
console.log = () => {};

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const token = process.env.GITHUB_TOKEN;
  if (token && typeof input === "string" && input.startsWith("https://api.github.com/")) {
    return realFetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
  }
  return realFetch(input, init);
};

async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(`HTTP ${res.status} ${body.error ?? ""} from ${new URL(url).host}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
}

/** Follow an XRPC list endpoint's cursor to the end. */
async function listAll<T>(url: string, key: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await getJson<Record<string, unknown>>(cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url);
    const batch = (page[key] as T[] | undefined) ?? [];
    items.push(...batch);
    cursor = batch.length > 0 ? (page.cursor as string | undefined) : undefined;
  } while (cursor);
  return items;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function auditClaim(did: string, uri: string, claim: ClaimRecord, trustedDids: Set<string>): Promise<void> {
  const finding: Finding = { uri, summary: `${claim.type}:${claim.identity?.subject ?? (claim as { subject?: string }).subject}  ${claim.claimUri ?? ""}` };

  // What /api/attest itself wrote: a top-level attestation and no sigs. Nothing accepts these as
  // valid, but one existing means somebody called the endpoint.
  if ("attestation" in claim) {
    found.rawAttest.push(finding);
    return;
  }

  const args = { did, uri, rkey: uri.split("/").pop()!, claim };
  let signature = await verifySignature(args, { trustedDids });
  if (signature.failureKind === "transient") signature = await verifySignature(args, { trustedDids });
  if (signature.error === "Signature does not cover the claim URI") {
    found.forged.push({ ...finding, detail: `signed at ${getPrimarySig(claim)!.signedAt}` });
    return;
  }
  if (!signature.verified) {
    (signature.failureKind === "transient" ? found.unchecked : found.invalid).push({ ...finding, detail: signature.error });
    return;
  }

  // Read the signed payload itself. signedFields is part of the record, so its owner can edit it.
  const payload = JSON.parse(Buffer.from(getPrimarySig(claim)!.attestation.split(".")[1]!, "base64url").toString()) as Record<string, unknown>;
  if ("claimUri" in payload) {
    found.ok.push(finding);
    return;
  }

  const proof = await verifyProof(createClaim(claim.claimUri, did), { timeout: 15_000 });
  if (proof.status !== ClaimStatus.VERIFIED) {
    found.legacyUnconfirmed.push({ ...finding, detail: `proof no longer verifies: ${proof.errors.join(", ") || "DID not found in it"}` });
    return;
  }
  const subject = proof.identity?.subject;
  // activitypub subjects are user@host, but have also been just the user
  const accepted = claim.type === "activitypub" ? [subject, subject?.split("@")[0]] : [subject];
  if (proof.providerId !== claim.type || (subject && !accepted.some((s) => s?.toLowerCase() === claim.identity.subject.toLowerCase()))) {
    found.legacyUnconfirmed.push({ ...finding, detail: `proof is for ${proof.providerId}:${subject}` });
    return;
  }
  found.legacyConfirmed.push(finding);
}

async function auditRepo(did: string, trustedDids: Set<string>): Promise<void> {
  let records: { uri: string; value: ClaimRecord }[];
  try {
    const pds = await resolvePds(did);
    records = await listAll(`${pds}/xrpc/com.atproto.repo.listRecords?repo=${did}&collection=${COLLECTION}&limit=100`, "records");
  } catch (err) {
    found.unchecked.push({ uri: `at://${did}`, summary: "could not list this repo", detail: message(err) });
    return;
  }

  for (const { uri, value } of records) {
    try {
      await auditClaim(did, uri, value, trustedDids);
    } catch (err) {
      found.unchecked.push({ uri, summary: "could not check this claim", detail: message(err) });
    }
  }
}

function section(title: string, findings: Finding[]): void {
  print(`\n${title}: ${findings.length}`);
  for (const f of findings) {
    print(`  ${f.summary}\n    ${f.uri}${f.detail ? `\n    ${f.detail}` : ""}`);
  }
}

async function main() {
  const trustedDids = await resolveTrustedSignerDids();
  if (trustedDids.size === 0) throw new Error("Could not resolve keytrace.dev to a DID");

  const repos = await listAll<{ did: string }>(`${RELAY}/xrpc/com.atproto.sync.listReposByCollection?collection=${COLLECTION}&limit=2000`, "repos");
  print(`Checking ${repos.length} repos...`);

  const queue = repos.map((r) => r.did);
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let did = queue.pop(); did; did = queue.pop()) await auditRepo(did, trustedDids);
    }),
  );

  section("FORGED (signed by /api/attest)", found.forged);
  section("CALLED /api/attest (record it wrote, not accepted as valid)", found.rawAttest);
  section("CHECK BY HAND (legacy signature, proof doesn't back it up)", found.legacyUnconfirmed);
  section("COULD NOT CHECK", found.unchecked);
  print(`\nFine: ${found.ok.length} signed with claimUri, ${found.legacyConfirmed.length} legacy with a working proof`);
  print(`Already rejected by verifiers: ${found.invalid.length}`);

  if (found.forged.length > 0 || found.rawAttest.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(message(err));
  process.exit(2);
});
