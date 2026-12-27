import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildShortWelcomeText, resolveWelcomeVisitMode } from "./welcome";

describe("once-per-day welcome mode", () => {
  it("plays full welcome only on the first visit of the calendar day", () => {
    assert.equal(resolveWelcomeVisitMode(null, "2026-12-13"), "full");
    assert.equal(resolveWelcomeVisitMode("2026-12-12", "2026-12-13"), "full");
    assert.equal(resolveWelcomeVisitMode("2026-12-13", "2026-12-13"), "short");
  });

  it("formats brief welcome message cleanly", () => {
    assert.equal(buildShortWelcomeText("Rihanur", "English"), "Welcome back, Rihanur!");
    assert.equal(buildShortWelcomeText("Rihanur", "Bangla"), "স্বাগতম, Rihanur!");
  });
});
