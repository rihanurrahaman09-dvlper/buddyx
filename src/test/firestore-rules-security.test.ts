import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { libraryItemInputSchema } from "@/lib/firestore-types";
import { createFirestoreServerClient } from "@/lib/firestore.server";
import { defaultSettings } from "@/lib/workspace";

const rulesPath = resolve(process.cwd(), "firestore.rules");
const rules = readFileSync(rulesPath, "utf8");
const profileSource = readFileSync(resolve(process.cwd(), "src/lib/firebase-profile.ts"), "utf8");

function extractFunctionBody(name: string): string {
  const marker = `function ${name}(`;
  const start = rules.indexOf(marker);
  expect(start, `Missing rules function ${name}`).toBeGreaterThanOrEqual(0);
  const braceStart = rules.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < rules.length; i++) {
    if (rules[i] === "{") depth++;
    if (rules[i] === "}") {
      depth--;
      if (depth === 0) return rules.slice(braceStart, i + 1);
    }
  }
  throw new Error(`Unclosed rules function ${name}`);
}

describe("Stage 3A security rules audit & schema compatibility", () => {
  it("fixes preservesImmutableField so existing fields cannot be removed or altered", () => {
    const body = extractFunctionBody("preservesImmutableField");
    expect(body).not.toMatch(/!\(\s*field in request\.resource\.data\s*\)/);
    expect(body).toMatch(/\(\s*field in request\.resource\.data\s*\)/);
    expect(body).toContain("request.resource.data[field] == resource.data[field]");
  });

  it("blocks client-writable trusted auth/authz claims on user profiles", () => {
    const body = extractFunctionBody("isValidUserProfile");
    expect(body).not.toContain("'emailVerified'");
    expect(body).not.toContain("'role'");
    expect(body).not.toContain("'isAdmin'");
    expect(body).not.toContain("'accountStatus'");
    expect(body).toContain("matchesAuthEmail(data)");
    expect(body).toContain("isOptionalHttpsUrl(data, 'photoURL', 2048)");
    expect(body).toContain("data.providers.size() <= 10");

    // Ensure firebase-profile.ts never writes emailVerified into Firestore payloads.
    const setDocBlocks = profileSource.match(/setDoc\([\s\S]*?\);/g) ?? [];
    expect(setDocBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of setDocBlocks) {
      expect(block).not.toContain("emailVerified");
    }
    expect(profileSource).not.toContain('data["emailVerified"]');
    expect(profileSource).toContain("emailVerified: currentUser.emailVerified");
  });

  it("keeps default-deny, owner-only access, and blocks user enumeration", () => {
    expect(rules).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
    expect(rules).toMatch(/match \/users\/\{uid\}\s*\{[\s\S]*?allow list: if false;/);
    expect(rules).toMatch(/match \/workspace\/\{docId\}\s*\{[\s\S]*?allow list: if false;/);
    expect(rules).toContain("isOwner(uid)");
    expect(rules).toContain("preservesImmutableField('uid')");
    expect(rules).toContain("preservesImmutableField('topicId')");
    expect(rules).toContain("preservesImmutableField('createdAt')");
    expect(rules).toContain("hasServerCreatedAt(request.resource.data)");
    expect(rules).toContain("hasServerUpdatedAt(request.resource.data)");
    expect(rules).toContain("preservesOrServerSetsCreatedAt()");
    expect(rules).toContain("preservesOrServerSetsTimestamp('lastLoginAt')");

    const createdAtBody = extractFunctionBody("preservesOrServerSetsCreatedAt");
    expect(createdAtBody).toContain("request.resource.data.createdAt == resource.data.createdAt");
    expect(createdAtBody).toContain("request.resource.data.createdAt == request.time");

    const updatedAtBody = extractFunctionBody("hasServerUpdatedAt");
    expect(updatedAtBody).toContain("('updatedAt' in data) && data.updatedAt == request.time");
  });

  it("keeps workspace settings rules allowlist and nested object validators in sync with settingsSchema", () => {
    const objBody = extractFunctionBody("isValidWorkspaceSettingsObject");
    const match = objBody.match(/s\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
    expect(match).not.toBeNull();
    const ruleKeys = [...match![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
    const schemaKeys = Object.keys(defaultSettings).sort();
    expect(ruleKeys).toEqual(schemaKeys);

    expect(extractFunctionBody("isValidVoiceTuning")).toContain(
      "vt.keys().hasOnly(['speed', 'pitchOffset', 'warmth'])",
    );
    expect(extractFunctionBody("isValidFocusStreak")).toContain(
      "fs.keys().hasOnly(['totalSessions', 'currentStreak', 'lastFocusDate'])",
    );
    expect(extractFunctionBody("isValidUserInfo")).toContain("'onboardingDone'");
    expect(extractFunctionBody("isValidAiCalibration")).toContain(
      "ac.keys().hasOnly(['alarmLeadMinutes', 'adviceNotes', 'universalRules'])",
    );
    expect(objBody).toContain("s.srProgress.keys().size() <= 500");
    expect(objBody).toContain("s.taskSnoozeCounts.keys().size() <= 500");
    expect(objBody).toContain("s.shortcuts.size() <= 8");
    expect(extractFunctionBody("isValidWorkspaceSettings")).toContain("data.versions.size() <= 10");
  });

  it("enforces cross-field storageType/url/localBlobId invariants in both rules and Zod", () => {
    const body = extractFunctionBody("isValidLibraryItem");
    expect(body).toContain("data.storageType == 'text'");
    expect(body).toContain("data.storageType == 'link'");
    expect(body).toContain("data.storageType == 'local-cache'");
    expect(body).toContain("isValidId(data.localBlobId)");
    expect(body).toContain("data.byteSize <= 26214400");

    // Text item with URL or localBlobId must fail.
    expect(
      libraryItemInputSchema.safeParse({
        title: "Note",
        kind: "note",
        content: "hi",
        url: "https://example.com",
        storageType: "text",
      }).success,
    ).toBe(false);
    expect(
      libraryItemInputSchema.safeParse({
        title: "Note",
        kind: "note",
        content: "hi",
        url: "",
        storageType: "text",
        localBlobId: "blob_1",
      }).success,
    ).toBe(false);

    // Link item without HTTPS URL or with localBlobId must fail.
    expect(
      libraryItemInputSchema.safeParse({
        title: "Link",
        kind: "link",
        content: "",
        url: "",
        storageType: "link",
      }).success,
    ).toBe(false);
    expect(
      libraryItemInputSchema.safeParse({
        title: "Link",
        kind: "link",
        content: "",
        url: "https://example.com",
        storageType: "link",
        localBlobId: "blob_1",
      }).success,
    ).toBe(false);

    // Local-cache item must require localBlobId + byteSize and empty url.
    expect(
      libraryItemInputSchema.safeParse({
        title: "Img",
        kind: "image",
        content: "",
        url: "https://example.com/a.png",
        storageType: "local-cache",
        localBlobId: "blob_1",
        byteSize: 123,
      }).success,
    ).toBe(false);
    expect(
      libraryItemInputSchema.safeParse({
        title: "Img",
        kind: "image",
        content: "",
        url: "",
        storageType: "local-cache",
        localBlobId: "blob_1",
        byteSize: null,
      }).success,
    ).toBe(false);
    expect(
      libraryItemInputSchema.safeParse({
        title: "Img",
        kind: "image",
        content: "",
        url: "",
        storageType: "local-cache",
        localBlobId: "blob_1",
        byteSize: 123,
      }).success,
    ).toBe(true);
  });

  it("denies cross-user paths and prefix-confusion paths in FirestoreServerClient", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = createFirestoreServerClient({
      uid: "user-123",
      idToken: "verified-token",
      projectId: "buddyx-e63c9",
      fetchImpl: fetchMock,
    });

    await expect(client.getDoc("users/user-999/memories/m1")).rejects.toThrow(/forbidden/i);
    await expect(client.getDoc("users/user-1234/memories/m1")).rejects.toThrow(/forbidden/i);
    await expect(client.setDoc("users/other/topics/t1", { title: "x" })).rejects.toThrow(
      /forbidden/i,
    );
    await expect(
      client.commitWrites([{ type: "delete", path: "users/user-123-evil/topics/t1" }]),
    ).rejects.toThrow(/forbidden/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
