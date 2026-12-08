import { safeFetchWrap } from "@atproto-labs/fetch-node";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** HTTPS only, and checks the address each hostname resolves to as it connects. Doesn't follow redirects. */
const fetchPublic = safeFetchWrap({
  // npm's metadata for a big package runs to several MB
  responseMaxSize: 10 * 1024 * 1024,
  allowCustomPort: true,
  forbiddenDomainNames: new Set(),
});

/**
 * `fetch` for URLs which come from users. Refuses private and local addresses, and follows
 * redirects itself so that each hop gets the same checks.
 */
export const safeFetch: typeof globalThis.fetch = async (input, init) => {
  let url = new URL(input instanceof Request ? input.url : input);
  const headers = new Headers(init?.headers);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetchPublic(url.href, { ...init, headers, redirect: "manual" });
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;

    await response.body?.cancel();
    const next = new URL(location, url);
    if (next.origin !== url.origin) headers.delete("authorization");
    url = next;
  }
  throw new Error("Too many redirects");
};
