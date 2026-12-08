import * as cheerio from "cheerio";

/** What can't come straight after a DID, or it's really a longer DID (`did:web:a.com` in `did:web:a.com.au`) or a path */
const DID_END = "(?![\\w/%-]|[.:]\\w)";
/** What can't come straight before a DID, as it would make it part of a link or a handle */
const DID_START = "(?<![\\w/=@.%#&?+-])";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The forms of a DID we look for: the whole thing, or a did:plc without its prefix */
export function didPatterns(did: string): string[] {
  return did.startsWith("did:plc:") ? [did, did.slice("did:plc:".length)] : [did];
}

/** Whether `text` has the DID anywhere in it. Only good enough where the place itself is the proof, like a DNS record. */
export function containsDid(text: string, did: string): boolean {
  if (did.startsWith("did:plc:")) return didPatterns(did).some((pattern) => text.includes(pattern));
  return new RegExp(escapeRegExp(did) + DID_END).test(text);
}

/**
 * Whether `text` states the DID, rather than happening to mention it.
 *
 * Posts and bios are full of other people's DIDs, because links to Bluesky, Tangled and keytrace
 * have them in the URL. If those counted, linking to somebody would let them claim your account.
 * So the DID has to be written out by itself, and not in a line quoted from somebody else. Posts
 * also have to mention keytrace, as people do discuss each other's DIDs.
 */
export function declaresDid(text: string, did: string, options: { mentionsKeytrace?: boolean } = {}): boolean {
  const own = text
    .split("\n")
    .filter((line) => !/^\s*(?:>|&gt;)/.test(line))
    .join("\n");
  if (options.mentionsKeytrace && !/keytrace/i.test(own)) return false;

  const [full, short] = didPatterns(did);
  const forms = [new RegExp(DID_START + escapeRegExp(full!) + DID_END)];
  // Without its prefix, a colon before it means this is the end of some longer identifier
  if (short) forms.push(new RegExp(`(?<!:)${DID_START}${escapeRegExp(short)}${DID_END}`));

  return own.split(/\s+/).some((word) => !word.includes("://") && forms.some((form) => form.test(word)));
}

/** The text a reader would see, with line breaks kept so separate paragraphs don't run together */
export function htmlToText(html: string): string {
  const $ = cheerio.load(html);
  $("br").replaceWith("\n");
  $("p, div, li, tr, td").prepend("\n").append("\n");
  return $.root().text().trim();
}
