import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDesktopCallbackUrl,
  buildDesktopErrorCallbackUrl,
  buildExternalAuthStartUrl,
  clearPendingDesktopAuthState,
  createPendingDesktopAuthState,
  extractAuthTokensFromUrl,
  extractDesktopAuthCallback,
  isAllowedDesktopTarget,
  isElectronDesktopEnvironment,
  launchExternalBrowserAuth,
  sanitizeInternalNextPath,
  shouldForceAccountSelect,
  stripAuthTokensFromSearch,
  validateAndConsumeDesktopAuthState,
} from "./desktop-auth";

test("isAllowedDesktopTarget allows localhost loopback and custom protocol only", () => {
  assert.equal(isAllowedDesktopTarget("http://127.0.0.1:43821/callback"), true);
  assert.equal(isAllowedDesktopTarget("http://localhost:43821/callback"), true);
  assert.equal(isAllowedDesktopTarget("buddyxbrain://auth"), true);
  assert.equal(isAllowedDesktopTarget("https://evil.example.com/steal"), false);
  assert.equal(isAllowedDesktopTarget("javascript:alert(1)"), false);
  assert.equal(isAllowedDesktopTarget(""), false);
});

test("isElectronDesktopEnvironment detects Electron bridge or user agent", () => {
  assert.equal(isElectronDesktopEnvironment({ isDesktopApp: true }, "Mozilla/5.0"), true);
  assert.equal(isElectronDesktopEnvironment({ openExternalAuth: () => {} }, "Mozilla/5.0"), true);
  assert.equal(
    isElectronDesktopEnvironment(undefined, "Mozilla/5.0 BuddyX/1.0 Electron/33.0.0 Chrome/130"),
    true,
  );
  assert.equal(
    isElectronDesktopEnvironment(undefined, "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36"),
    false,
  );
});

test("buildExternalAuthStartUrl points to /auth with desktop_callback, desktop_redirect, state, start_auth=1, and prompt=select_account", () => {
  const url = buildExternalAuthStartUrl("https://buddyx.app", {
    state: "state_xyz_123",
  });
  const parsed = new URL(url);
  assert.equal(parsed.pathname, "/auth");
  assert.equal(parsed.searchParams.get("desktop_callback"), "http://127.0.0.1:43821/callback");
  assert.equal(parsed.searchParams.get("desktop_redirect"), "buddyxbrain://auth");
  assert.equal(parsed.searchParams.get("state"), "state_xyz_123");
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

test("buildDesktopCallbackUrl uses fragment for buddyxbrain:// and query for loopback callback", () => {
  const deepLink = buildDesktopCallbackUrl("buddyxbrain://auth", {
    idToken: "gid.jwt.token",
    oauthAccessToken: "ya29.oauth",
    state: "state-abc",
  });
  const parsedDeep = new URL(deepLink);
  assert.equal(parsedDeep.protocol, "buddyxbrain:");
  assert.equal(parsedDeep.search, "");
  const deepHash = new URLSearchParams(parsedDeep.hash.slice(1));
  assert.equal(deepHash.get("id_token"), "gid.jwt.token");
  assert.equal(deepHash.get("oauth_access_token"), "ya29.oauth");
  assert.equal(deepHash.get("state"), "state-abc");
  assert.equal(deepHash.get("next"), "/chat");

  const localTarget = buildDesktopCallbackUrl("http://127.0.0.1:43821/callback", {
    idToken: "gid.jwt.token",
    oauthAccessToken: "ya29.oauth",
    state: "state-abc",
  });
  const parsedLocal = new URL(localTarget);
  assert.equal(parsedLocal.origin, "http://127.0.0.1:43821");
  assert.equal(parsedLocal.pathname, "/callback");
  assert.equal(parsedLocal.searchParams.get("id_token"), "gid.jwt.token");
  assert.equal(parsedLocal.searchParams.get("state"), "state-abc");
  assert.equal(parsedLocal.searchParams.get("next"), "/chat");
});

test("buildDesktopErrorCallbackUrl encodes errors into deep link fragment safely", () => {
  const target = buildDesktopErrorCallbackUrl("buddyxbrain://auth", {
    error: "access_denied",
    errorDescription: "User cancelled",
    state: "st-1",
  });
  const parsed = new URL(target);
  const hash = new URLSearchParams(parsed.hash.slice(1));
  assert.equal(hash.get("error"), "access_denied");
  assert.equal(hash.get("error_description"), "User cancelled");
  assert.equal(hash.get("state"), "st-1");
});

test("extractDesktopAuthCallback & extractAuthTokensFromUrl read query, hash, and deep-link URLs and sanitize next", () => {
  const extracted = extractDesktopAuthCallback(
    "buddyxbrain://auth#id_token=id123&oauth_access_token=oa456&state=s1&next=https%3A%2F%2Fevil.com",
  );
  assert.equal(extracted.idToken, "id123");
  assert.equal(extracted.oauthAccessToken, "oa456");
  assert.equal(extracted.state, "s1");
  assert.equal(extracted.next, "/chat");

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
});

test("sanitizeInternalNextPath blocks open redirects", () => {
  assert.equal(sanitizeInternalNextPath("/chat"), "/chat");
  assert.equal(sanitizeInternalNextPath("/planner?tab=today"), "/planner?tab=today");
  assert.equal(sanitizeInternalNextPath("https://evil.com"), "/chat");
  assert.equal(sanitizeInternalNextPath("//evil.com/path"), "/chat");
});

test("pending OAuth state enforces presence, match, TTL expiry, and single-use replay protection", () => {
  clearPendingDesktopAuthState();
  const created = createPendingDesktopAuthState({ nowMs: 1_000, ttlMs: 60_000 });
  assert.ok(created.state.length >= 16);

  const missing = validateAndConsumeDesktopAuthState(null, { nowMs: 2_000 });
  assert.equal(missing.valid, false);
  assert.equal(missing.reason, "missing");

  const mismatch = validateAndConsumeDesktopAuthState("wrong-state", { nowMs: 2_000 });
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.reason, "mismatch");

  const ok = validateAndConsumeDesktopAuthState(created.state, { nowMs: 5_000 });
  assert.equal(ok.valid, true);

  const replayed = validateAndConsumeDesktopAuthState(created.state, { nowMs: 6_000 });
  assert.equal(replayed.valid, false);
  assert.equal(replayed.reason, "replayed");

  const expiring = createPendingDesktopAuthState({ nowMs: 10_000, ttlMs: 5_000 });
  const expired = validateAndConsumeDesktopAuthState(expiring.state, { nowMs: 20_000 });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "expired");
  clearPendingDesktopAuthState();
});

test("stripAuthTokensFromSearch cleans auth params while preserving unrelated params", () => {
  assert.equal(
    stripAuthTokensFromSearch(
      "?id_token=a&oauth_access_token=b&state=s&next=%2Fchat&prompt=select_account&foo=bar",
    ),
    "?foo=bar",
  );
  assert.equal(stripAuthTokensFromSearch("?access_token=a&refresh_token=b"), "");
});

test("launchExternalBrowserAuth awaits async Electron IPC results and handles failures cleanly", async () => {
  assert.equal(
    await launchExternalBrowserAuth("https://buddyxbrain.lovable.app/auth", {
      openExternalAuth: async () => true,
    }),
    true,
  );
  assert.equal(
    await launchExternalBrowserAuth("https://buddyxbrain.lovable.app/auth", {
      openExternalAuth: async () => false,
    }),
    false,
  );
  assert.equal(
    await launchExternalBrowserAuth("https://buddyxbrain.lovable.app/auth", {
      openExternalAuth: async () => {
        throw new Error("IPC error");
      },
    }),
    false,
  );
  assert.equal(
    await launchExternalBrowserAuth("https://buddyxbrain.lovable.app/auth", {
      openExternalUrl: async () => true,
    }),
    true,
  );
  assert.equal(
    await launchExternalBrowserAuth("https://buddyxbrain.lovable.app/auth", undefined),
    false,
  );
});
