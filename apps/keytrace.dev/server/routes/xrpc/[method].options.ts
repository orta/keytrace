/** CORS preflight. The headers themselves come from the /xrpc/** route rule in nuxt.config.ts. */
export default defineEventHandler((event) => sendNoContent(event));
