import { describe, it, expect, vi, beforeEach } from "vitest";
import discord from "../../src/serviceProviders/discord.js";
import { createClaim, verifyClaim } from "../../src/claim.js";
import { ClaimStatus } from "../../src/types.js";

describe("discord service provider", () => {
  describe("URI matching", () => {
    for (const { uri, shouldMatch } of discord.tests) {
      it(`${shouldMatch ? "accepts" : "rejects"} ${uri}`, () => {
        const match = uri.match(discord.reUri);
        expect(Boolean(match)).toBe(shouldMatch);
      });
    }
  });

  describe("processURI", () => {
    it("extracts invite code from discord.gg URL", () => {
      const uri = "https://discord.gg/abc123";
      const match = uri.match(discord.reUri)!;
      const result = discord.processURI(uri, match);

      expect(result.profile.display).toBe("abc123");
      expect(result.profile.uri).toBe("https://discord.gg/abc123");
      expect(result.proof.request.fetcher).toBe("http");
      expect(result.proof.request.uri).toBe("https://discord.com/api/v10/invites/abc123?with_counts=false&with_expiration=true");
      expect(result.proof.request.format).toBe("json");
    });

    it("extracts invite code from discord.com/invite URL", () => {
      const uri = "https://discord.com/invite/my-server";
      const match = uri.match(discord.reUri)!;
      const result = discord.processURI(uri, match);

      expect(result.profile.display).toBe("my-server");
      expect(result.proof.request.uri).toBe("https://discord.com/api/v10/invites/my-server?with_counts=false&with_expiration=true");
    });

    it("sets the proof target to the inviter's display name", () => {
      const uri = "https://discord.gg/abc123";
      const { proof } = discord.processURI(uri, uri.match(discord.reUri)!);
      expect(proof.target).toEqual([{ path: ["inviter", "global_name"], relation: "declares", format: "text" }]);
    });
  });

  describe("postprocess", () => {
    it("extracts inviter username and avatar", () => {
      const uri = "https://discord.gg/abc123";
      const match = uri.match(discord.reUri)!;

      const inviteResponse = {
        guild: {
          id: "123456789",
          name: "My Server",
          icon: "guild_icon_hash",
        },
        inviter: {
          id: "987654321",
          username: "alice",
          global_name: "Alice Smith",
          avatar: "avatar_hash",
        },
      };

      const result = discord.postprocess!(inviteResponse, match);

      expect(result.subject).toBe("alice");
      expect(result.displayName).toBe("alice");
      expect(result.profileUrl).toBe("https://discord.com/users/987654321");
      expect(result.avatarUrl).toBe("https://cdn.discordapp.com/avatars/987654321/avatar_hash.png");
    });

    it("refuses to attest when there is no inviter", () => {
      const match = "https://discord.gg/abc123".match(discord.reUri)!;
      expect(() => discord.postprocess!({ guild: { id: "123456789", name: "alice" } }, match)).toThrow(/who made it/);
      expect(() => discord.postprocess!({}, match)).toThrow(/who made it/);
    });
  });

  it("has a proof text which fits in a display name", () => {
    expect(discord.getProofText("did:plc:abcdefghijklmnopqrst2345")).toBe("abcdefghijklmnopqrst2345");
  });

  describe("getRecommendations", () => {
    const match = "https://discord.gg/abc123".match(discord.reUri)!;

    it("warns when the inviter is missing", () => {
      expect(discord.getRecommendations!({}, match)[0]).toContain("invite link");
    });

    it("shows the current display name", () => {
      expect(discord.getRecommendations!({ inviter: { username: "alice", global_name: "Alice Smith" } }, match)[0]).toContain("Alice Smith");
    });
  });

  describe("verifyClaim integration (mocked fetch)", () => {
    const did = "did:plc:abcdefghijklmnopqrst2345";

    beforeEach(() => {
      vi.restoreAllMocks();
    });

    function mockFetch(globalName: string, guildName = "My Server") {
      const inviteResponse = {
        guild: { id: "123456789", name: guildName },
        inviter: { id: "987654321", username: "alice", global_name: globalName, avatar: "avatar_hash" },
      };
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(inviteResponse) }));
    }

    it("verifies when the inviter's display name is the proof text", async () => {
      mockFetch(discord.getProofText(did));
      const result = await verifyClaim(createClaim("https://discord.gg/abc123", did));
      expect(result.status).toBe(ClaimStatus.VERIFIED);
      expect(result.identity?.subject).toBe("alice");
    });

    it("fails when only the server has the DID", async () => {
      mockFetch("Alice", `keytrace:${did}`);
      const result = await verifyClaim(createClaim("https://discord.gg/abc123", did));
      expect(result.status).toBe(ClaimStatus.FAILED);
    });
  });
});
