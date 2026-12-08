import { afterEach, describe, expect, it, vi } from "vitest";
import { safeFetch } from "../safe-fetch";

describe("safeFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    "http://example.com/",
    "http://127.0.0.1:2480/health",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://10.0.0.1/",
    "https://169.254.169.254/latest/meta-data/",
    "https://localhost:2480/",
    "file:///etc/passwd",
  ])("refuses %s", async (url) => {
    await expect(safeFetch(url)).rejects.toThrow();
  });

  /** Load a copy on top of a fake network, recording what actually gets requested */
  async function withNetwork(respond: (url: string) => Response) {
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (request: Request) => {
      requests.push(request);
      return respond(request.url);
    });
    vi.resetModules();
    return { requests, safeFetch: (await import("../safe-fetch")).safeFetch };
  }

  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it.each(["http://127.0.0.1:2480/", "https://127.0.0.1/", "http://tap.railway.internal/"])("refuses a redirect to %s", async (location) => {
    const network = await withNetwork(() => redirect(location));
    await expect(network.safeFetch("https://evil.com/")).rejects.toThrow();
    expect(network.requests).toHaveLength(1);
  });

  it("follows public redirects, without passing credentials on to another site", async () => {
    const network = await withNetwork((url) => (url === "https://a.com/" ? redirect("https://b.com/proof") : new Response("proof")));
    const response = await network.safeFetch("https://a.com/", { headers: { Authorization: "secret", Accept: "text/plain" } });
    expect(await response.text()).toBe("proof");
    expect(network.requests.map((r) => r.headers.get("authorization"))).toEqual(["secret", null]);
    expect(network.requests[1]!.headers.get("accept")).toBe("text/plain");
  });

  it("gives up on redirect loops", async () => {
    const network = await withNetwork(() => redirect("https://a.com/"));
    await expect(network.safeFetch("https://a.com/")).rejects.toThrow("Too many redirects");
  });
});
