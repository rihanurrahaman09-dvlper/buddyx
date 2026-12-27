import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDesktopCallbackUrl,
  buildExternalAuthStartUrl,
  extractAuthTokensFromUrl,
  isAllowedDesktopTarget,
  shouldForceAccountSelect,
  stripAuthTokensFromSearch,
} from "./desktop-auth";

test("isAllowedDesktopTarget allows localhost loopback and custom protocol only", () => {
  assert.equal(isAllowedDesktopTarget("http://127.0.0.1:43821/callback"), true);
  assert.equal(isAllowedDesktopTarget("http://localhost:43821/callback"), true);
  assert.equal(isAllowedDesktopTarget("buddyxbrain://auth"), true);
  assert.equal(isAllowedDesktopTarget("https://evil.example.com/steal"), false);
  assert.equal(isAllowedDesktopTarget("javascript:alert(1)"), false);
  assert.equal(isAllowedDesktopTarget(""), false);
});

test("buildExternalAuthStartUrl points directly to /auth with desktop_callback, start_auth=1, and prompt=select_account", () => {
  const url = buildExternalAuthStartUrl("https://buddyx.app");
  const parsed = new URL(url);
  assert.equal(parsed.pathname, "/auth");
  assert.equal(parsed.searchParams.get("desktop_callback"), "http://127.0.0.1:43821/callback");
  assert.equal(parsed.searchParams.get("start_auth"), "1");
  assert.equal(parsed.searchParams.get("prompt"), "select_account");
});

test("shouldForceAccountSelect detects start_auth=1 or prompt=select_account", () => {
  assert.equal(shouldForceAccountSelect("?start_auth=1&prompt=select_account"), true);
  assert.equal(shouldForceAccountSelect("?prompt=select_account"), true);
  assert.equal(
    shouldForceAccountSelect("?desktop_callback=http://127.0.0.1:43821/callback"),
    false,
  );
});

test("buildDesktopCallbackUrl encodes tokens and next=/chat cleanly", () => {
  const target = buildDesktopCallbackUrl("http://127.0.0.1:43821/callback", {
    access_token: "acc+1/2=",
    refresh_token: "ref+3/4=",
  });
  const parsed = new URL(target);
  assert.equal(parsed.origin, "http://127.0.0.1:43821");
  assert.equal(parsed.pathname, "/callback");
  assert.equal(parsed.searchParams.get("access_token"), "acc+1/2=");
  assert.equal(parsed.searchParams.get("refresh_token"), "ref+3/4=");
  assert.equal(parsed.searchParams.get("next"), "/chat");
});

test("extractAuthTokensFromUrl reads query, hash, and deep-link URLs", () => {
  assert.deepEqual(
    extractAuthTokensFromUrl(
      "http://127.0.0.1:43821/callback?access_token=abc&refresh_token=xyz&next=%2Fchat",
    ),
    { accessToken: "abc", refreshToken: "xyz", next: "/chat" },
  );
  assert.deepEqual(
    extractAuthTokensFromUrl("buddyxbrain://auth#access_token=h1&refresh_token=h2"),
    {
      accessToken: "h1",
      refreshToken: "h2",
      next: null,
    },
  );
  assert.deepEqual(extractAuthTokensFromUrl("?token=tok123", ""), {
    accessToken: "tok123",
    refreshToken: "",
    next: null,
  });
});

test("stripAuthTokensFromSearch cleans auth params while preserving unrelated params", () => {
  assert.equal(
    stripAuthTokensFromSearch(
      "?access_token=a&refresh_token=b&next=%2Fchat&prompt=select_account&foo=bar",
    ),
    "?foo=bar",
  );
  assert.equal(stripAuthTokensFromSearch("?access_token=a&refresh_token=b"), "");
});
