import { COLLECTION_NSID, serviceProviders, createClaim, verifyClaim, ClaimStatus } from "@keytrace/runner";
import { createAttestation, createStatusAttestation, type Attestation } from "./attestation";

function toSignature(kid: string, attestation: Attestation) {
  return {
    kid,
    src: attestation.signingKey.uri,
    signedAt: attestation.signedAt,
    attestation: attestation.sig,
    signedFields: attestation.signedFields,
  };
}

/**
 * Check that the external account behind `claimUri` points back at `did` and, only if it does,
 * build the signed dev.keytrace.claim record for it. Nothing is written to a repo.
 *
 * Safe to call for a DID that hasn't authenticated: the proof itself has to name the DID, and the
 * DID is part of the signed payload, so the record only validates inside that DID's own repo.
 */
export async function buildVerifiedClaim(did: string, claimUri: string) {
  const matches = serviceProviders.matchUri(claimUri);
  if (matches.length === 0) {
    return { ok: false as const, error: "UnsupportedClaimUri" as const, message: "Claim URI does not match any known service provider" };
  }

  const result = await verifyClaim(createClaim(claimUri, did), { timeout: 10_000 });
  if (result.status !== ClaimStatus.VERIFIED) {
    return {
      ok: false as const,
      error: "VerificationFailed" as const,
      message: `Claim verification failed: ${result.errors.join(", ") || "Could not verify ownership"}`,
    };
  }

  // Use the provider that actually verified, not the first match. A URI can match several
  // providers (e.g. @acme/keytrace-claim matches both npm and npmorg, and only the registry can
  // say which fits), and the first one is free to fail and let a later one succeed.
  // Non-null: an empty `matches` already returned above
  const { provider, match } = matches.find((m) => m.provider.id === result.providerId) ?? matches[0]!;
  const processed = provider.processURI(claimUri, match);

  // Identity per dev.keytrace.claim#identity, falling back to the processed profile
  const identity = {
    subject: result.identity?.subject ?? processed.profile.display.replace(/^@/, ""),
    avatarUrl: result.identity?.avatarUrl,
    profileUrl: result.identity?.profileUrl ?? processed.profile.uri,
    displayName: result.identity?.displayName,
    // Set only by providers whose subject is a shared namespace (npmorg), naming the account that
    // proved access to it
    account: result.identity?.account,
  };

  const attestation = await createAttestation(did, provider.id, identity.subject, claimUri, identity.account);
  const now = new Date().toISOString();
  const statusAttestation = await createStatusAttestation(did, claimUri, "verified", now);

  return {
    ok: true as const,
    record: {
      $type: COLLECTION_NSID,
      type: provider.id,
      claimUri,
      identity,
      sigs: [toSignature(`attest:${provider.id}`, attestation), toSignature("status", statusAttestation)],
      status: "verified",
      lastVerifiedAt: now,
      createdAt: now,
    },
  };
}
