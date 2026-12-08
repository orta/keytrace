/**
 * POST /api/claims
 *
 * Create a new identity claim record in the authenticated user's ATProto repo.
 * Requires authentication. Body: { claimUri: string, comment?: string }
 */

import { COLLECTION_NSID } from "@keytrace/runner";
import { getSessionAgent } from "~/server/utils/session";
import { buildVerifiedClaim } from "~/server/utils/verified-claim";
import { addRecentClaim } from "~/server/utils/recent-claims";
import { putLinkedClaim } from "~/server/utils/linkedclaims";

export default defineEventHandler(async (event) => {
  const { did, agent } = await getSessionAgent(event);

  const body = await readBody<{
    claimUri?: string;
    comment?: string;
  }>(event);

  if (!body?.claimUri || typeof body.claimUri !== "string") {
    throw createError({ statusCode: 400, statusMessage: "Missing claimUri" });
  }

  // Verify the claim first to ensure it's valid, then build the signed record
  console.log(`[claims] Verifying claim: uri=${body.claimUri} did=${did}`);
  const outcome = await buildVerifiedClaim(did, body.claimUri);
  if (!outcome.ok) {
    console.log(`[claims] Rejected: ${outcome.error}: ${outcome.message}`);
    throw createError({ statusCode: 400, statusMessage: outcome.message });
  }

  const record = { ...outcome.record, comment: body.comment };
  const { type, identity, createdAt } = record;

  try {
    console.log(`[claims] Creating record: repo=${did} collection=${COLLECTION_NSID}`);
    console.log(`[claims] Record:`, JSON.stringify(record));

    const result = await agent.com.atproto.repo.createRecord({
      repo: did,
      collection: COLLECTION_NSID,
      record,
    });

    console.log(`[claims] Success: uri=${result.data.uri} cid=${result.data.cid}`);

    // Create LinkedClaim record (best-effort, don't fail the request)
    try {
      const rkey = result.data.uri.split("/").pop()!;
      await putLinkedClaim({
        rkey,
        keytraceAtUri: result.data.uri,
        keytraceRecord: record,
        subjectUri: identity.profileUrl ?? body.claimUri,
        providerId: type,
        subjectLabel: identity.subject,
        confidence: 1.0,
        statusAt: createdAt,
        createdAt,
      });
    } catch (error) {
      console.error("[claims] Failed to create LinkedClaim record:", error);
    }

    // Add to recent claims feed (best-effort, don't fail the request)
    try {
      const profile = await agent.getProfile({ actor: did }).catch(() => null);
      await addRecentClaim({
        did,
        handle: profile?.data.handle ?? did,
        avatar: profile?.data.avatar,
        type,
        subject: identity.subject,
        displayName: identity.displayName ?? type.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        createdAt,
        identity: {
          subject: identity.subject,
          avatarUrl: identity.avatarUrl,
          profileUrl: identity.profileUrl,
          displayName: identity.displayName,
        },
      });
    } catch (error) {
      console.error("[claims] Failed to update recent claims feed:", error);
    }

    return {
      uri: result.data.uri,
      cid: result.data.cid,
      record,
    };
  } catch (err: unknown) {
    console.error(`[claims] Failed to create claim record:`, err);
    if (err && typeof err === "object" && "status" in err) {
      console.error(`[claims] HTTP status: ${(err as any).status}`);
    }
    if (err && typeof err === "object" && "headers" in err) {
      const wwwAuth = (err as any).headers?.get?.("www-authenticate") ?? (err as any).headers?.["www-authenticate"];
      if (wwwAuth) console.error(`[claims] WWW-Authenticate: ${wwwAuth}`);
    }
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to create claim record",
    });
  }
});
