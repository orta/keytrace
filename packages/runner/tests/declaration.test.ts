import { describe, expect, it } from "vitest";
import { containsDid, declaresDid, htmlToText } from "../src/declaration.js";

const ID = "abcdefghijklmnopqrst2345";
const DID = `did:plc:${ID}`;

describe("declaresDid", () => {
  it.each([`I'm linking my keytrace.dev: ${DID}`, DID, ID, `keytrace:${DID}`, `"${DID}"`, `(${DID}).`, `Engineer. ${DID}, he/him`, `See https://bsky.app/profile/${DID} ${DID}`])(
    "accepts %s",
    (text) => {
      expect(declaresDid(text, DID)).toBe(true);
    },
  );

  it.each([
    `https://bsky.app/profile/${DID}`,
    `bsky.app/profile/${DID}`,
    `https://keytrace.dev/${DID}`,
    `at://${DID}/app.bsky.feed.post/3abc`,
    `${DID}/app.bsky.feed.post/3abc`,
    `https://example.com/?id=${ID}`,
    `@${DID}`,
    `x${ID}`,
    `${DID}abc`,
    `> I'm linking my keytrace.dev: ${DID}\nnice one`,
    `&gt; ${DID}`,
    "nothing here",
  ])("rejects %s", (text) => {
    expect(declaresDid(text, DID)).toBe(false);
  });

  it("can require a mention of keytrace, outside of any quote", () => {
    expect(declaresDid(`${DID} is spamming me`, DID, { mentionsKeytrace: true })).toBe(false);
    expect(declaresDid(`> keytrace?\n${DID}`, DID, { mentionsKeytrace: true })).toBe(false);
    expect(declaresDid(`Keytrace: ${DID}`, DID, { mentionsKeytrace: true })).toBe(true);
  });
});

it("doesn't mistake one did:web for a longer one", () => {
  for (const matches of [containsDid, declaresDid]) {
    expect(matches("did:web:alice.com", "did:web:alice.com")).toBe(true);
    expect(matches("I am did:web:alice.com.", "did:web:alice.com")).toBe(true);
    expect(matches("did:web:alice.com.au", "did:web:alice.com")).toBe(false);
    expect(matches("did:web:alice.com:bob", "did:web:alice.com")).toBe(false);
  }
});

it("keeps paragraphs apart and links whole when converting HTML", () => {
  expect(declaresDid(htmlToText(`<p>keytrace: ${DID}</p><p>Hello</p>`), DID)).toBe(true);
  const mastodonLink = `<a href="https://bsky.app/profile/${DID}"><span class="invisible">https://</span><span class="ellipsis">bsky.app/profile/did:plc:abc</span><span class="invisible">defghijklmnopqrst2345</span></a>`;
  expect(htmlToText(mastodonLink)).toBe(`https://bsky.app/profile/${DID}`);
});
