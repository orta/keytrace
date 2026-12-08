import type { ServiceProvider } from "./types.js";

interface DiscordInviteResponse {
  inviter?: {
    id?: string;
    username?: string;
    global_name?: string | null;
    avatar?: string | null;
  };
}

/**
 * Discord service provider
 *
 * Discord profiles aren't public, but an invite link shows who made it. Users prove an account is
 * theirs by setting its display name to their DID and then linking to an invite they created.
 */
const discord: ServiceProvider = {
  id: "discord",
  name: "Discord",
  homepage: "https://discord.com",
  reUri: /^https:\/\/discord(?:\.gg|\.com\/invite)\/([a-zA-Z0-9-]+)\/?$/,
  isAmbiguous: false,

  ui: {
    description: "Link via a Discord server invite",
    icon: "discord",
    inputLabel: "Invite URL",
    inputPlaceholder: "https://discord.gg/abc123",
    instructions: [
      "In Discord, go to **User Settings → Profiles** and change your **Display Name** to the text below",
      "Create an invite link to any server you're in, and edit it to **never expire**",
      "Copy the invite URL and paste it below",
      "Once it's verified you can change your display name back, but re-verifying will need it again",
    ],
    proofTemplate: "{shortDid}",
  },

  processURI(uri, match) {
    const [, inviteCode] = match;
    return {
      profile: {
        display: inviteCode,
        uri: `https://discord.gg/${inviteCode}`,
      },
      proof: {
        request: {
          uri: `https://discord.com/api/v10/invites/${inviteCode}?with_counts=false&with_expiration=true`,
          fetcher: "http",
          format: "json",
        },
        target: [
          // The invite only shows who made it, and anyone in a server can make one. So the proof has
          // to be something only that person controls, which rules out the server's name.
          { path: ["inviter", "global_name"], relation: "declares", format: "text" },
        ],
      },
    };
  },

  postprocess(data) {
    const { inviter } = data as DiscordInviteResponse;
    if (!inviter?.id || !inviter.username) {
      throw new Error("This invite doesn't say who made it. Create one yourself, rather than using a server's custom link");
    }

    return {
      subject: inviter.username,
      avatarUrl: inviter.avatar ? `https://cdn.discordapp.com/avatars/${inviter.id}/${inviter.avatar}.png` : undefined,
      profileUrl: `https://discord.com/users/${inviter.id}`,
      // Not the display name, which is the proof at this point
      displayName: inviter.username,
    };
  },

  // Display names are at most 32 characters, so leave off the did:plc: prefix
  getProofText(did) {
    return did.replace("did:plc:", "");
  },

  getProofLocation() {
    return `Set your Discord display name to the proof text, then create a permanent invite link to any server`;
  },

  getRecommendations(data) {
    const { inviter } = data as DiscordInviteResponse;
    if (!inviter) {
      return ["Could not see who made this invite link. Make sure it hasn't expired, and that you created it yourself rather than using a server's custom link."];
    }
    return [`This invite was made by ${inviter.username}, whose display name is "${inviter.global_name ?? "(empty)"}". Change it to the verification text.`];
  },

  tests: [
    { uri: "https://discord.gg/abc123", shouldMatch: true },
    { uri: "https://discord.gg/abc123/", shouldMatch: true },
    { uri: "https://discord.com/invite/abc123", shouldMatch: true },
    { uri: "https://discord.com/invite/abc123/", shouldMatch: true },
    { uri: "https://discord.gg/my-server-name", shouldMatch: true },
    { uri: "https://discord.com/channels/123/456", shouldMatch: false },
    { uri: "https://discord.com/users/123", shouldMatch: false },
    { uri: "https://discordapp.com/invite/abc123", shouldMatch: false },
  ],
};

export default discord;
