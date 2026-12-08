import { expect, it } from "vitest";
import { isSameAccount } from "../same-account";

const record = (type: string, subject: string) => ({ type, claimUri: "https://example.com", identity: { subject } });
const verified = (providerId: string, subject?: string) => ({ providerId, identity: subject ? { subject } : undefined });

it("accepts the account in the record", () => {
  expect(isSameAccount(record("github", "Alice"), verified("github", "alice"))).toBe(true);
  expect(isSameAccount(record("dns", "example.com"), verified("dns"))).toBe(true);
});

it("accepts old ActivityPub subjects without the server", () => {
  expect(isSameAccount(record("activitypub", "alice"), verified("activitypub", "alice@example.com"))).toBe(true);
  expect(isSameAccount(record("activitypub", "alice@other.com"), verified("activitypub", "alice@example.com"))).toBe(false);
});

it("rejects a different account or claim type", () => {
  expect(isSameAccount(record("github", "torvalds"), verified("github", "mallory"))).toBe(false);
  expect(isSameAccount(record("npm", "acme"), verified("npmorg", "acme"))).toBe(false);
});
