import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaim, verifyClaim } from "../../src/claim.js";

const { resolveTxt } = vi.hoisted(() => ({ resolveTxt: vi.fn() }));
vi.mock("dns", () => ({ default: { promises: { resolveTxt } }, promises: { resolveTxt } }));

const ALICE = "did:plc:aliceaaaaaaaaaaaaaaaaaaa";
const BOB = "did:plc:bobaaaaaaaaaaaaaaaaaaaaa";

describe("dns", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Verify example.com as Alice. Without a website, every request to it fails */
  async function verify(records: Record<string, string[][]>, website?: () => Response) {
    resolveTxt.mockImplementation(async (name: string) => {
      if (!records[name]) throw new Error("ENOTFOUND");
      return records[name];
    });
    const fetch = vi.fn(async (_url: string) => {
      if (!website) throw new Error("fetch failed");
      return website();
    });
    vi.stubGlobal("fetch", fetch);
    const { status } = await verifyClaim(createClaim("dns:example.com", ALICE));
    return { status, requested: fetch.mock.calls.map(([url]) => url) };
  }

  it.each(["example.com", "_keytrace.example.com"])("accepts a keytrace record at %s, with no website", async (name) => {
    expect((await verify({ [name]: [[`keytrace-verification=${ALICE}`]] })).status).toBe("verified");
  });

  it("accepts an existing _atproto record, without asking the website", async () => {
    expect(await verify({ "_atproto.example.com": [["did=", ALICE]] })).toEqual({ status: "verified", requested: [] });
  });

  it("accepts an atproto-did file", async () => {
    expect(await verify({}, () => new Response(`${ALICE}\n`))).toEqual({
      status: "verified",
      requested: ["https://example.com/.well-known/atproto-did"],
    });
  });

  it("prefers the _atproto record to the file", async () => {
    expect((await verify({ "_atproto.example.com": [[`did=${BOB}`]] }, () => new Response(ALICE))).status).toBe("failed");
  });

  it("ignores _atproto when it has two DIDs", async () => {
    expect((await verify({ "_atproto.example.com": [[`did=${BOB}`], [`did=${ALICE}`]] })).status).toBe("failed");
  });

  it.each<[string, () => Response]>([
    ["somebody else's DID", () => new Response(BOB)],
    ["a page which mentions the DID", () => new Response(`<html><body>${ALICE}</body></html>`)],
    ["a DID after the first line", () => new Response(`hello\n${ALICE}`)],
    ["an error page", () => new Response(ALICE, { status: 404 })],
  ])("rejects a file with %s", async (_name, website) => {
    expect((await verify({}, website)).status).toBe("failed");
  });
});
