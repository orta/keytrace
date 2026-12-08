import { isValidDid } from "@keytrace/runner";
import { buildVerifiedClaim } from "~/server/utils/verified-claim";
import { xrpcError } from "~/server/utils/xrpc";

export default defineEventHandler(async (event) => {
  const method = getRouterParam(event, "method");

  if (method !== "dev.keytrace.verifyClaim") {
    return xrpcError(event, 404, "MethodNotImplemented", `XRPC method ${method} is not implemented by this server`);
  }

  const body = await readBody<{ did?: unknown; claimUri?: unknown } | undefined>(event).catch(() => undefined);
  const did = body?.did;
  const claimUri = body?.claimUri;

  if (typeof did !== "string" || typeof claimUri !== "string" || !did || !claimUri) {
    return xrpcError(event, 400, "InvalidRequest", "Missing required fields: did, claimUri");
  }

  if (!isValidDid(did)) {
    return xrpcError(event, 400, "InvalidRequest", "did must be a did:plc or did:web identifier");
  }

  try {
    const outcome = await buildVerifiedClaim(did, claimUri);
    if (!outcome.ok) return xrpcError(event, 400, outcome.error, outcome.message);
    return { record: outcome.record };
  } catch (err) {
    console.error(`[xrpc] ${method} failed: uri=${claimUri} did=${did}`, err);
    return xrpcError(event, 500, "InternalServerError", "Could not verify the claim");
  }
});
