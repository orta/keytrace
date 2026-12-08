import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaim, verifyClaim } from "../src/claim.js";

/**
 * Ways somebody could try to claim an account which isn't theirs. Mallory controls everything
 * carrying their DID here, and none of it should ever verify as an account called "victim".
 */
const MALLORY = "did:plc:malloryaaaaaaaaaaaaaaaaa";
const PROOF = `I'm linking my keytrace.dev: ${MALLORY}`;

const ldJson = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const hnItem = (by: string, text: string) =>
  `<tr class="athing"><td><span class="comhead"><a href="user?id=${by}" class="hnuser">${by}</a></span><div class="commtext">${text}</div></td></tr>`;
const redditThread = (post: object, comment: object) => [{ data: { children: [{ data: post }] } }, { data: { children: [{ data: comment }] } }];

async function verify(uri: string, response: unknown) {
  vi.stubGlobal("fetch", async () => new Response(typeof response === "string" ? response : JSON.stringify(response)));
  const result = await verifyClaim(createClaim(uri, MALLORY));
  return result.status === "verified" ? `${result.providerId}:${result.identity?.subject}` : result.status;
}

describe("impersonation", () => {
  beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => {}));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each<[string, string, unknown]>([
    [
      "replying to the victim on Hacker News",
      "https://news.ycombinator.com/item?id=1",
      `<table class="fatitem">${hnItem("victim", "hello")}</table><table class="comment-tree">${hnItem("mallory", PROOF)}</table>`,
    ],
    [
      "the victim's username in an Instagram URL",
      "https://www.instagram.com/victim/p/ABC/",
      `<meta property="og:title" content="${PROOF}"><meta property="og:url" content="https://www.instagram.com/mallory/p/ABC/">`,
    ],
    [
      "a fake byline in an Instagram caption",
      "https://www.instagram.com/p/ABC/",
      `<meta property="og:title" content="${PROOF}"><meta property="og:description" content="mallory: 1 likes - victim on May 1: ${PROOF}">`,
    ],
    ["a Mastodon account on another server", "https://mastodon.social/@victim@evil.example", { username: "victim", acct: "victim@evil.example", note: PROOF }],
    ["a Mastodon post from another server", "https://mastodon.social/@victim/123", { id: "123", content: PROOF, account: { username: "victim", acct: "victim@evil.example" } }],
    ["a Discord server named after the victim", "https://discord.gg/abc", { guild: { id: "1", name: "victim", description: PROOF } }],
    ["a Discord invite the victim made", "https://discord.gg/abc", { guild: { id: "1", name: PROOF }, inviter: { id: "2", username: "victim", global_name: "Victim" } }],
    [
      "a Steam group the victim is in",
      "https://steamcommunity.com/id/victim",
      `<profile><steamID64>76561197960287930</steamID64><groups><group><summary><![CDATA[${PROOF}]]></summary></group></groups></profile>`,
    ],
    ["a LinkedIn company page", "https://www.linkedin.com/posts/victim_activity-1", ldJson({ articleBody: PROOF, author: { url: "https://www.linkedin.com/company/victim" } })],
    ["the victim linking to Mallory on X", "https://x.com/victim/status/1", { tweet: { text: `keytrace! https://keytrace.dev/${MALLORY}`, author: { screen_name: "victim" } } }],
    ["the victim linking to Mallory in a bio", "https://bsky.app/profile/victim.com", { handle: "victim.com", description: `I work for bsky.app/profile/${MALLORY}` }],
    [
      "the victim quoting Mallory on Reddit",
      "https://www.reddit.com/r/a/comments/b/c/d/",
      redditThread({ author: "x" }, { id: "d", author: "victim", body: `&gt; ${PROOF}\n\nwhat is this?` }),
    ],
    ["a gist without an owner", "https://gist.github.com/victim/abc123", { files: { "keytrace.json": { content: MALLORY } } }],
    [
      "the victim linking to Mallory's post on ORCiD",
      "https://orcid.org/0000-0000-0000-0000",
      { person: { "researcher-urls": { "researcher-url": [{ url: { value: `https://bsky.app/profile/${MALLORY}/post/3abc` } }] } } },
    ],
  ])("fails with %s", async (_, uri, response) => {
    expect(["failed", "error"]).toContain(await verify(uri, response));
  });

  it("names the author of a Reddit post, not its top comment", async () => {
    const thread = redditThread({ author: "mallory", selftext: PROOF }, { id: "c1", author: "victim", body: "nice post" });
    expect(await verify("https://www.reddit.com/r/test/comments/abc/hi/", thread)).toBe("reddit:mallory");
    expect(await verify("https://www.reddit.com/u/victim/s/abc", thread)).toBe("failed");
  });

  it("names the publisher of an npm package, not its maintainers", async () => {
    const packument = { maintainers: [{ name: "victim" }], versions: { "0.0.1": { did: MALLORY, _npmUser: { name: "mallory" } } } };
    expect(await verify("https://www.npmjs.com/package/keytrace-victim", packument)).toBe("npm:mallory");
  });

  it("includes the server in Mastodon names", async () => {
    expect(await verify("https://evil.example/@victim", { username: "victim", acct: "victim", note: PROOF })).toBe("activitypub:victim@evil.example");
  });
});
