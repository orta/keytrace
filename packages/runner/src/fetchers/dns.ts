import { DEFAULT_TIMEOUT } from "../constants.js";
import { isValidDid } from "../claim.js";
import { runnerFetch } from "./client.js";

/** Kept short because plenty of domains have no website to answer */
const WELL_KNOWN_TIMEOUT = 3000;

export interface DnsFetchResult {
  domain: string;
  records: {
    txt: string[];
  };
  /** Debug info showing which locations were checked */
  _locations?: {
    root: string[];
    _keytrace: string[];
    _atproto: string[];
    wellKnown: string[];
  };
}

export interface DnsFetchOptions {
  timeout?: number;
}

/**
 * Check if the Node.js `dns` module is available.
 * This is more reliable than checking `typeof window` since SSR frameworks
 * and edge runtimes can have `window` defined or `dns` unavailable.
 */
async function hasDnsModule(): Promise<boolean> {
  try {
    await import("dns");
    return true;
  } catch {
    return false;
  }
}

/**
 * The record which sets a domain up as an ATProto handle. As in the handle spec, only `did=`
 * values count and having more than one is ambiguous, so neither does.
 */
function handleRecord(records: string[][]): string[] {
  const found = records.map((chunks) => chunks.join("")).filter((record) => record.startsWith("did="));
  return found.length === 1 ? found : [];
}

/** The DID a domain's website gives for its ATProto handle. A missing or broken website is not an error. */
async function fetchWellKnownDid(domain: string): Promise<string[]> {
  try {
    const response = await runnerFetch(`https://${domain}/.well-known/atproto-did`, {
      headers: { "User-Agent": "keytrace-runner/1.0", Accept: "text/plain" },
      signal: AbortSignal.timeout(WELL_KNOWN_TIMEOUT),
    });
    if (!response.ok) return [];

    const did = (await response.text()).split("\n")[0].trim();
    return isValidDid(did) ? [did] : [];
  } catch (error) {
    console.debug(`No atproto-did file for ${domain}: ${error instanceof Error ? error.message : "Unknown error"}`);
    return [];
  }
}

/**
 * Fetch the places a domain can name a DID.
 *
 * Checks TXT records on the root domain and the _keytrace subdomain, then the domain's ATProto
 * handle: the _atproto TXT record or, only when there isn't one, /.well-known/atproto-did.
 * Returns null in environments where DNS resolution is not available.
 */
export async function fetch(domain: string, options: DnsFetchOptions = {}): Promise<DnsFetchResult | null> {
  if (!(await hasDnsModule())) {
    console.debug("DNS fetching is not available in this environment");
    return null;
  }

  const timeout = options.timeout ?? DEFAULT_TIMEOUT;

  try {
    const dns = await import("dns");
    const dnsPromises = dns.promises;

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("DNS timeout")), timeout);
    });

    // Check the root domain, the _keytrace subdomain, and ATProto's _atproto subdomain
    const rootDomain = domain;
    const keytraceDomain = `_keytrace.${domain}`;
    const atprotoDomain = `_atproto.${domain}`;

    const fetchPromise = Promise.all([
      dnsPromises.resolveTxt(rootDomain).catch(() => []),
      dnsPromises.resolveTxt(keytraceDomain).catch(() => []),
      dnsPromises.resolveTxt(atprotoDomain).catch(() => []),
    ]);

    const [rootRecords, keytraceRecords, atprotoRecords] = await Promise.race([fetchPromise, timeoutPromise]);

    const locations = {
      root: rootRecords.flat(),
      _keytrace: keytraceRecords.flat(),
      _atproto: handleRecord(atprotoRecords),
      wellKnown: [] as string[],
    };
    if (locations._atproto.length === 0) locations.wellKnown = await fetchWellKnownDid(domain);

    return {
      domain,
      records: { txt: Object.values(locations).flat() },
      // Include which locations were checked for debugging
      _locations: locations,
    };
  } catch (error) {
    if (error instanceof Error && error.message === "DNS timeout") {
      throw error;
    }
    // DNS lookup failed (NXDOMAIN, etc.)
    console.debug(`DNS lookup failed for ${domain}: ${error instanceof Error ? error.message : "Unknown error"}`);
    return null;
  }
}
