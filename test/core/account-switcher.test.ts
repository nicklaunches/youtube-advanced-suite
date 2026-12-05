import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { StudioSession } from "../../src/core/browser/session.ts";
import {
  ACCOUNT_SWITCHER_MAX_CHARS,
  ACCOUNT_SWITCHER_URL,
  parseAccountSwitcher,
  parseAccountSwitcherText,
} from "../../src/core/parsers/account-switcher.ts";
import { FAKE_CHANNEL_ID } from "../../src/testing/fake-studio.ts";
import { FakeDriver, FakePage, SIGN_IN, STUDIO, SWITCHER_SECRET, switcherAnswer } from "../support/fake-browser.ts";
import { FIXTURES_DIR } from "../support/helpers.ts";

const fixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "switcher/account-switcher.json"), "utf8")) as {
  status: number;
  response: unknown;
};
const fixtureText = `)]}'\n${JSON.stringify(fixture.response)}`;

/** The fixture's answer with one entry's fields changed. */
function withEntry(change: (item: Record<string, unknown>) => void): unknown {
  const copy = structuredClone(fixture.response) as {
    data: { actions: { getMultiPageMenuAction: { menu: { multiPageMenuRenderer: { sections: unknown[] } } } }[] };
  };
  const section = copy.data.actions[0]?.getMultiPageMenuAction.menu.multiPageMenuRenderer.sections[0] as {
    accountSectionListRenderer: {
      contents: { accountItemSectionRenderer: { contents: { accountItem?: unknown }[] } }[];
    };
  };
  const first = section.accountSectionListRenderer.contents[0]?.accountItemSectionRenderer.contents[0];
  change(first?.accountItem as Record<string, unknown>);
  return copy;
}

describe("account switcher parser", () => {
  test("reads the channels of the hand-built answer: id from the Studio page, name, handle, picture, selected", () => {
    assert.deepEqual(parseAccountSwitcherText(fixtureText), [
      {
        channelId: "UCFakeChannel90000000000",
        title: "Title 1",
        handle: "@handle1",
        avatarUrl: "https://avatar.example/picture-1=s88",
        selected: true,
      },
      {
        channelId: "UCFakeChannel90000000001",
        title: "Title 2",
        handle: "@handle2",
        avatarUrl: "https://avatar.example/picture-2=s88",
        selected: false,
      },
      {
        channelId: "UCFakeChannel90000000002",
        title: "Title 3",
        handle: null,
        avatarUrl: "https://avatar.example/picture-3=s88",
        selected: false,
      },
    ]);
  });

  test("nothing of the account header, the tokens, the sign-in URLs or the bylines is read", () => {
    const out = JSON.stringify(parseAccountSwitcherText(fixtureText));
    assert.ok(!out.includes("SECRET"), out);
    assert.ok(!out.includes("accounts.example"));
    assert.ok(
      !JSON.stringify(parseAccountSwitcherText(switcherAnswer([{ id: FAKE_CHANNEL_ID, title: "A" }]))).includes(
        SWITCHER_SECRET,
      ),
    );
  });

  test("an absolute Studio URL counts; another host, a non-channel path or a bad id does not", () => {
    const pick = (url: unknown) =>
      parseAccountSwitcher(
        withEntry((item) => {
          (
            item.serviceEndpoint as { selectActiveIdentityEndpoint: { nextNavigationEndpoint: unknown } }
          ).selectActiveIdentityEndpoint.nextNavigationEndpoint = { urlEndpoint: { url } };
        }),
      )?.map((c) => c.channelId);
    assert.deepEqual(pick(`${STUDIO}/channel/${FAKE_CHANNEL_ID}`)?.[0], FAKE_CHANNEL_ID);
    assert.deepEqual(pick(`${STUDIO}/channel/${FAKE_CHANNEL_ID}/videos`)?.[0], FAKE_CHANNEL_ID);
    const others = ["UCFakeChannel90000000001", "UCFakeChannel90000000002"];
    for (const bad of [
      `https://www.example.com/channel/${FAKE_CHANNEL_ID}`,
      `https://studio.youtube.com.example.com/channel/${FAKE_CHANNEL_ID}`,
      `${STUDIO}/`,
      `${STUDIO}/channel/UCshort`,
      "javascript:alert(1)",
      42,
      undefined,
    ])
      assert.deepEqual(pick(bad), others, String(bad));
  });

  test("defensive: wrong shapes give null, an empty list gives []; disabled and channel-less entries are skipped", () => {
    assert.equal(parseAccountSwitcherText("not json"), null);
    assert.equal(parseAccountSwitcherText(")]}'\n[]"), null);
    assert.equal(parseAccountSwitcher(null), null);
    assert.equal(parseAccountSwitcher({ data: { actions: [{}] } }), null);
    assert.deepEqual(
      parseAccountSwitcher({
        actions: [{ getMultiPageMenuAction: { menu: { multiPageMenuRenderer: { sections: [] } } } }],
      }),
      [],
    );
    const disabled = parseAccountSwitcher(
      withEntry((item) => {
        item.isDisabled = true;
      }),
    );
    assert.deepEqual(
      disabled?.map((c) => c.channelId),
      ["UCFakeChannel90000000001", "UCFakeChannel90000000002"],
    );
    const noChannel = parseAccountSwitcher(
      withEntry((item) => {
        item.hasChannel = false;
      }),
    );
    assert.equal(noChannel?.length, 2);
    assert.equal(parseAccountSwitcherText(`)]}'\n${" ".repeat(ACCOUNT_SWITCHER_MAX_CHARS)}{}`), null);
  });

  test("a channel listed twice is kept once, selected when either entry is; long names are cut", () => {
    const text = switcherAnswer([
      { id: FAKE_CHANNEL_ID, title: "x".repeat(500) },
      { id: FAKE_CHANNEL_ID, title: "Again", selected: true },
    ]);
    const list = parseAccountSwitcherText(text);
    assert.equal(list?.length, 1);
    assert.equal(list?.[0]?.selected, true);
    assert.equal(list?.[0]?.title?.length, 200);
  });
});

describe("StudioSession.accountChannels", () => {
  const open = async (page: FakePage) => StudioSession.open(new FakeDriver(() => page), "http://127.0.0.1:1");

  test("sends Studio's own GET from the tool's tab and returns only the parsed channels", async () => {
    const page = new FakePage({ get: () => ({ status: 200, text: fixtureText }) });
    page.current = `${STUDIO}/channel/${FAKE_CHANNEL_ID}`;
    const s = await open(page);
    const list = await s.accountChannels();
    assert.deepEqual(page.gets, [ACCOUNT_SWITCHER_URL]);
    assert.equal(ACCOUNT_SWITCHER_URL, `${STUDIO}/getAccountSwitcherEndpoint`);
    assert.equal(list?.length, 3);
    assert.equal(page.sent.length, 0, "no POST");
  });

  test("not on a Studio channel page, an error status, a failure or an empty list: null", async () => {
    const off = new FakePage({ get: () => ({ status: 200, text: fixtureText }) });
    off.current = SIGN_IN;
    assert.equal(await (await open(off)).accountChannels(), null);
    assert.deepEqual(off.gets, [], "no request from a sign-in page");
    for (const get of [
      () => ({ status: 401, text: fixtureText }),
      () => ({ status: 200, text: "<html>" }),
      () => ({ status: 200, text: switcherAnswer([]) }),
      () => {
        throw new Error("Failed to fetch");
      },
    ]) {
      const page = new FakePage({ get });
      page.current = `${STUDIO}/channel/${FAKE_CHANNEL_ID}`;
      assert.equal(await (await open(page)).accountChannels(), null);
    }
  });
});
