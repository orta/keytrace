interface RecordedClaim {
  type?: string;
  claimUri: string;
  identity?: { subject?: string };
}

/**
 * Whether a fresh verification is for the account named in an existing claim record.
 *
 * The same URL can lead to a different account later on, e.g. after a rename, and the record is
 * the user's to edit, so a working proof alone doesn't back up what the record says.
 */
export function isSameAccount(record: RecordedClaim, verified: { providerId?: string; identity?: { subject?: string } }): boolean {
  if (record.type !== verified.providerId) return false;

  // Providers like DNS don't report a subject, because the claim URI already names the account
  const subject = verified.identity?.subject?.toLowerCase();
  if (!subject) return true;

  const recorded = record.identity?.subject?.toLowerCase();
  // ActivityPub subjects are user@host, but used to be just the user
  return recorded === subject || (record.type === "activitypub" && recorded === subject.split("@")[0]);
}
