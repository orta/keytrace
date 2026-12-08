type Fetch = typeof globalThis.fetch;

let customFetch: Fetch | undefined;

/**
 * Replace the `fetch` used to load proofs and profiles.
 *
 * Claim URIs come from strangers and some can point at any host, so a server running this must
 * pass one which refuses private addresses, including after a redirect.
 */
export function setFetch(fetch: Fetch | undefined): void {
  customFetch = fetch;
}

export const runnerFetch: Fetch = (input, init) => (customFetch ?? globalThis.fetch)(input, init);
