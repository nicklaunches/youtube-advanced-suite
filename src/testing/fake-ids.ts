/**
 * The only id shapes allowed in committed fixtures and demo data. Anything else that looks like a YouTube id fails the
 * fixture check in test/fixtures-are-clean.test.ts.
 */
export const FAKE_ID_PATTERNS: readonly RegExp[] = [
  /^FakeVid\d{4}$/,
  /^UCFakeChannel\d{11}$/,
  /^PLFakePlaylist\d{4}$/,
  /^FakePlace\d{4}$/,
  /^FakeElement\d{4}$/,
  /^FakePost\d{4}$/,
  /^FakeComment\d{15}(\.FakeReply\d{2})?$/,
];

export const isFakeId = (s: string): boolean => FAKE_ID_PATTERNS.some((p) => p.test(s));
