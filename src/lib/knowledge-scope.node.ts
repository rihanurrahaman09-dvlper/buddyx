import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isCreatorAccount, formatFounderLine, CO_FOUNDER_NAME } from "./founder";
import { classifyLearningScope, containsPersonalPii, isVisibleMemoryTag } from "./knowledge-scope";

describe("Founder privacy & knowledge scoping", () => {
  it("keeps Founder strictly tied to creator email and shows Rihanur Rahaman + Tausif Kamal otherwise", () => {
    assert.equal(CO_FOUNDER_NAME, "Tausif Kamal");
    assert.equal(isCreatorAccount("urorw527@gmail.com"), true);
    assert.equal(isCreatorAccount("URORW527@GMAIL.COM "), true);
    assert.equal(isCreatorAccount("other@example.com"), false);
    assert.equal(formatFounderLine("other@example.com").primaryFounder, "Rihanur Rahaman");
    assert.equal(formatFounderLine("urorw527@gmail.com").primaryFounder, "Rihanur Rahaman (You)");
  });

  it("blocks personal PII from ever becoming universal knowledge and hides UNIVERSAL UI tags", () => {
    assert.equal(containsPersonalPii("My school is Dhaka College"), true);
    assert.equal(containsPersonalPii("Call me at +8801712345678"), true);
    assert.equal(
      classifyLearningScope("My exam is tomorrow and email me@test.com", "universal"),
      "personal",
    );
    assert.equal(
      classifyLearningScope(
        "Always answer step by step concisely without extra fluff",
        "universal",
      ),
      "universal",
    );
    assert.equal(isVisibleMemoryTag("UNIVERSAL"), false);
    assert.equal(isVisibleMemoryTag("PERMANENT"), true);
    assert.equal(isVisibleMemoryTag("CHAT_LEARNED"), true);
  });
});
