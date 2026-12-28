import { describe, expect, it } from "vitest";
import {
  cleanTopicTitle,
  formatCompactRelativeTime,
  groupTopicsByRecency,
} from "@/lib/chat-history";
import {
  extractExplicitMemoryRequest,
  isNewConversationIntent,
  shouldAttemptAutoMemory,
} from "@/lib/memory-capture";

describe("extractExplicitMemoryRequest", () => {
  it("extracts leading remember / set in memory phrases immediately", () => {
    expect(extractExplicitMemoryRequest("Remember that my exam is on Friday")).toEqual({
      content: "my exam is on Friday",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });

    expect(extractExplicitMemoryRequest("set it in memory: my sister is Sara")).toEqual({
      content: "my sister is Sara",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });

    expect(extractExplicitMemoryRequest("Hey BuddyX, save to memory I prefer dark mode")).toEqual({
      content: "I prefer dark mode",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });

    expect(extractExplicitMemoryRequest("don't forget my doctor appointment at 5pm")).toEqual({
      content: "my doctor appointment at 5pm",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });
  });

  it("extracts trailing inline memory commands", () => {
    expect(extractExplicitMemoryRequest("My favorite color is blue, remember this")).toEqual({
      content: "My favorite color is blue",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });

    expect(extractExplicitMemoryRequest("I live in Dhaka set it in memory")).toEqual({
      content: "I live in Dhaka",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });
  });

  it("extracts advice rules and Bangla memory commands", () => {
    expect(extractExplicitMemoryRequest("From now on always speak briefly")).toEqual({
      content: "always speak briefly",
      tag: "ADVICE",
      fromPreviousTurn: false,
    });

    expect(extractExplicitMemoryRequest("মনে রেখো আমার পরীক্ষা রবিবার")).toEqual({
      content: "আমার পরীক্ষা রবিবার",
      tag: "PERMANENT",
      fromPreviousTurn: false,
    });
  });

  it("falls back to previous user turn on bare 'remember that' commands", () => {
    expect(extractExplicitMemoryRequest("set it in memory", "My bike number is DH-4821")).toEqual({
      content: "My bike number is DH-4821",
      tag: "PERMANENT",
      fromPreviousTurn: true,
    });
    expect(extractExplicitMemoryRequest("remember this", null)).toBeNull();
  });

  it("ignores normal questions without explicit memory commands", () => {
    expect(extractExplicitMemoryRequest("What is the weather today?")).toBeNull();
    expect(extractExplicitMemoryRequest("Play some relaxing music")).toBeNull();
  });
});

describe("isNewConversationIntent", () => {
  it("recognizes requests to start a fresh conversation", () => {
    expect(isNewConversationIntent("start a new conversation")).toBe(true);
    expect(isNewConversationIntent("Hey BuddyX, new chat")).toBe(true);
    expect(isNewConversationIntent("please start fresh")).toBe(true);
    expect(isNewConversationIntent("reset this conversation")).toBe(true);
    expect(isNewConversationIntent("নতুন চ্যাট শুরু করো")).toBe(true);
  });

  it("rejects unrelated prompts", () => {
    expect(isNewConversationIntent("continue our conversation about physics")).toBe(false);
    expect(isNewConversationIntent("what did we talk about yesterday?")).toBe(false);
  });
});

describe("shouldAttemptAutoMemory", () => {
  it("allows meaningful personal facts, plans, people, and preferences", () => {
    expect(shouldAttemptAutoMemory("My brother Rafi plays football")).toBe(true);
    expect(shouldAttemptAutoMemory("I have a deadline on Monday")).toBe(true);
    expect(shouldAttemptAutoMemory("I love mango lassi")).toBe(true);
    expect(shouldAttemptAutoMemory("remember this")).toBe(true);
  });

  it("skips trivial greetings, media controls, and new conversation commands", () => {
    expect(shouldAttemptAutoMemory("hello")).toBe(false);
    expect(shouldAttemptAutoMemory("play music")).toBe(false);
    expect(shouldAttemptAutoMemory("start a new conversation")).toBe(false);
  });
});

describe("chat-history helpers", () => {
  const now = new Date("2026-12-27T15:00:00.000Z");

  it("cleans and truncates long topic titles cleanly", () => {
    expect(cleanTopicTitle("   ")).toBe("New conversation");
    expect(cleanTopicTitle("  Math   homework\nhelp  ")).toBe("Math homework help");
    const longTitle = "A".repeat(100);
    expect(cleanTopicTitle(longTitle).endsWith("…")).toBe(true);
    expect(cleanTopicTitle(longTitle).length).toBeLessThanOrEqual(68);
  });

  it("formats compact relative times", () => {
    expect(formatCompactRelativeTime("2026-12-27T14:59:40.000Z", now)).toBe("Just now");
    expect(formatCompactRelativeTime("2026-12-27T14:45:00.000Z", now)).toBe("15m ago");
    expect(formatCompactRelativeTime("2026-12-27T12:00:00.000Z", now)).toBe("3h ago");
    expect(formatCompactRelativeTime("2026-12-26T12:00:00.000Z", now)).toBe("Yesterday");
  });

  it("groups conversations by recency in descending order", () => {
    const groups = groupTopicsByRecency(
      [
        { id: "old", title: "Old chat", updated_at: "2026-11-10T10:00:00.000Z" },
        { id: "week", title: "Earlier this week", updated_at: "2026-12-24T10:00:00.000Z" },
        { id: "yday", title: "Yesterday chat", updated_at: "2026-12-26T10:00:00.000Z" },
        { id: "t1", title: "Today older", updated_at: "2026-12-27T08:00:00.000Z" },
        { id: "t2", title: "Today latest", updated_at: "2026-12-27T14:50:00.000Z" },
      ],
      now,
    );

    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "This week", "Older"]);
    expect(groups[0]?.items.map((i) => i.id)).toEqual(["t2", "t1"]);
    expect(groups[1]?.items.map((i) => i.id)).toEqual(["yday"]);
    expect(groups[2]?.items.map((i) => i.id)).toEqual(["week"]);
    expect(groups[3]?.items.map((i) => i.id)).toEqual(["old"]);
  });
});
