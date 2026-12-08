import type { ServiceProvider } from "./types.js";

/**
 * ActivityPub (Mastodon/Fediverse) service provider
 *
 * Users can prove ownership of their Mastodon/Fediverse account in two ways:
 * 1. Add their DID to their profile bio or metadata fields
 * 2. Create a post/status containing their DID
 *
 * The claim URI can be either a profile URL or a status URL.
 */
const activitypub: ServiceProvider = {
  id: "activitypub",
  name: "Mastodon",
  homepage: "https://joinmastodon.org",

  // Match both profile URLs and status URLs:
  // Profile: https://instance/@username
  // Status: https://instance/@username/123456789
  reUri: /^https:\/\/((?:[a-z0-9-]+\.)+[a-z0-9-]+)\/@([^/@?#]+)(?:\/(\d+))?\/?$/i,

  // Could match other ActivityPub software with same URL pattern
  isAmbiguous: true,

  ui: {
    description: "Link via your Mastodon profile or post",
    icon: "at-sign",
    inputLabel: "Profile or Post URL",
    inputPlaceholder: "https://mastodon.social/@username",
    instructions: [
      "**Option 1:** Add to your profile bio or metadata fields at **Edit profile** → add your DID to your bio or create a field labeled `keytrace`",
      "**Option 2:** Create a post/status containing the verification content",
      "Copy the URL of your profile or post",
      "Paste the URL below",
    ],
    proofTemplate: "I'm linking my keytrace.dev: {did}",
  },

  processURI(uri, match) {
    const [, domain, username, statusId] = match;

    // Determine if this is a profile or a status
    const isStatus = statusId !== undefined;

    if (isStatus) {
      // Status verification - fetch the post and check its content
      return {
        profile: {
          display: `@${username}@${domain}`,
          uri: `https://${domain}/@${username}`,
        },
        proof: {
          request: {
            uri,
            fetcher: "activitypub",
            format: "json",
          },
          target: [
            // Check status content (HTML content)
            { path: ["content"], relation: "declares", mentionsKeytrace: true, format: "text" },
          ],
        },
      };
    } else {
      // Profile verification - check bio and fields
      return {
        profile: {
          display: `@${username}@${domain}`,
          uri,
        },
        proof: {
          request: {
            uri,
            fetcher: "activitypub",
            format: "json",
          },
          target: [
            // Check profile bio/summary (HTML content)
            { path: ["summary"], relation: "declares", format: "text" },
            // Check profile fields (Mastodon-style verification fields)
            { path: ["attachment", "*", "value"], relation: "declares", format: "text" },
          ],
        },
      };
    }
  },

  postprocess(data, match) {
    const domain = match[1].toLowerCase();
    type Actor = { preferredUsername?: string; name?: string; icon?: { url?: string } };
    // A status has its author inside, while a profile is the author
    const response = data as Actor & { attributedTo?: Actor };
    const author = response.attributedTo ?? response;
    const username = author.preferredUsername;

    if (!username) {
      throw new Error(`Could not tell which ${domain} account this belongs to`);
    }

    return {
      // Usernames are only unique within a server
      subject: `${username}@${domain}`,
      displayName: author.name || username,
      profileUrl: `https://${domain}/@${username}`,
      avatarUrl: author.icon?.url,
    };
  },

  getProofText(did) {
    return `I'm linking my keytrace.dev: ${did}`;
  },

  getProofLocation() {
    return `Add to your profile bio or metadata field, or create a post containing it`;
  },

  tests: [
    // Profile URLs
    { uri: "https://mastodon.social/@alice", shouldMatch: true },
    { uri: "https://fosstodon.org/@bob/", shouldMatch: true },
    { uri: "https://hachyderm.io/@user", shouldMatch: true },
    // Status URLs
    { uri: "https://mastodon.social/@alice/123456789", shouldMatch: true },
    { uri: "https://fosstodon.org/@bob/987654321", shouldMatch: true },
    { uri: "https://hachyderm.io/@user/111222333", shouldMatch: true },
    { uri: "https://mastodon.social/@alice/123456789/", shouldMatch: true },
    // Should NOT match other patterns
    { uri: "https://twitter.com/alice", shouldMatch: false },
    { uri: "https://mastodon.social/alice", shouldMatch: false },
    { uri: "https://mastodon.social/@alice/activity", shouldMatch: false },
    // Accounts from another server, which can share a local account's username
    { uri: "https://mastodon.social/@alice@example.com", shouldMatch: false },
    // Hosts which aren't what they look like
    { uri: "https://mastodon.social@example.com/@alice", shouldMatch: false },
    { uri: "https://localhost/@alice", shouldMatch: false },
    { uri: "https://example.com:8443/@alice", shouldMatch: false },
  ],
};

export default activitypub;
