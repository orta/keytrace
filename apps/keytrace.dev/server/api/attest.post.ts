/**
 * POST /api/attest
 *
 * Disabled: always responds 410 and does nothing. Attestations are only created alongside
 * verification, via POST /api/claims or the dev.keytrace.verifyClaim XRPC method.
 */
export default defineEventHandler(() => {
  throw createError({
    statusCode: 410,
    statusMessage: "Gone",
    message: "/api/attest has been disabled. If you are using this, tell me: @orta.io on Bluesky",
  });
});
