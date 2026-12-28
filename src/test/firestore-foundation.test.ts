import { describe, expect, it, vi } from "vitest";
import {
  assertWithinDocumentBudget,
  capWorkspaceVersions,
  chunkArray,
  deriveMemoryFields,
  FIRESTORE_LIMITS,
  firestoreIdSchema,
  libraryItemInputSchema,
  normalizeFolderId,
  plannerTaskInputSchema,
  reminderInputSchema,
} from "@/lib/firestore-types";
import {
  LOCAL_ONLY_STORAGE_NOTICE,
  prepareLocalBinaryLibraryItem,
  prepareTextOrLinkLibraryItem,
  type LibraryBinaryStorage,
  type LocalBinaryRecord,
} from "@/lib/library-storage";
import {
  createFirestoreServerClient,
  decodeFirestoreDoc,
  encodeFirestoreValue,
} from "@/lib/firestore.server";
import { defaultSettings } from "@/lib/workspace";

describe("Stage 3A Firestore types & validators", () => {
  it("accepts UUIDs and Firestore auto IDs while rejecting unsafe path characters", () => {
    expect(firestoreIdSchema.safeParse("550e8400-e29b-41d4-a716-446655440000").success).toBe(true);
    expect(firestoreIdSchema.safeParse("abc123XYZ_def-456").success).toBe(true);
    expect(firestoreIdSchema.safeParse("../otherUser/doc").success).toBe(false);
    expect(firestoreIdSchema.safeParse("a/b").success).toBe(false);
    expect(firestoreIdSchema.safeParse("").success).toBe(false);
  });

  it("normalizes folder IDs deterministically for case/whitespace equivalence", () => {
    expect(normalizeFolderId("  Physics   Notes ")).toBe(normalizeFolderId("physics notes"));
    expect(normalizeFolderId("Biology")).not.toBe(normalizeFolderId("Chemistry"));
    expect(firestoreIdSchema.safeParse(normalizeFolderId("Study / 2026!")).success).toBe(true);
  });

  it("caps workspace versions history to max snapshots and enforces document budget", () => {
    const history = Array.from({ length: 15 }, (_, i) => ({
      ...defaultSettings,
      userInfo: { ...defaultSettings.userInfo, goals: `Goal ${i}` },
    }));
    const capped = capWorkspaceVersions(history, defaultSettings);
    expect(capped.length).toBe(FIRESTORE_LIMITS.maxWorkspaceVersions);
    expect(capped.at(-1)?.userInfo.goals).toBe(defaultSettings.userInfo.goals);

    expect(() =>
      assertWithinDocumentBudget({ big: "x".repeat(FIRESTORE_LIMITS.maxDocumentBytes + 10) }),
    ).toThrow(/exceeds safe size limit/i);
  });

  it("validates reminders, planner tasks, and tagged memories", () => {
    expect(
      reminderInputSchema.safeParse({
        title: "Revise physics",
        dueAt: "2027-01-01T10:00:00.000Z",
        recurrence: "daily",
      }).success,
    ).toBe(true);
    expect(
      reminderInputSchema.safeParse({
        title: "Bad",
        dueAt: "not-a-date",
        recurrence: "once",
      }).success,
    ).toBe(false);
    expect(plannerTaskInputSchema.safeParse({ title: "Read", day: "2027-01-02" }).success).toBe(
      true,
    );
    expect(plannerTaskInputSchema.safeParse({ title: "Read", day: "02-01-2027" }).success).toBe(
      false,
    );
    const mem = deriveMemoryFields("[PERMANENT] Loves concise voice replies");
    expect(mem.tag).toBe("PERMANENT");
    expect(mem.contentLower).toContain("concise voice replies");
  });

  it("chunks write batches cleanly", () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("Stage 3A Spark-free library storage adapter", () => {
  it("accepts text notes and HTTPS links but strictly rejects inline base64 data URLs", () => {
    const note = prepareTextOrLinkLibraryItem({
      title: "Chapter 1 Notes",
      kind: "note",
      content: "Energy is conserved.",
    });
    expect(note.storageType).toBe("text");
    expect(note.syncNotice).toBeNull();

    const link = prepareTextOrLinkLibraryItem({
      title: "MIT Lecture",
      kind: "video",
      url: "https://example.com/lecture",
    });
    expect(link.storageType).toBe("link");

    expect(() =>
      prepareTextOrLinkLibraryItem({
        title: "Huge Image",
        kind: "image",
        url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
      }),
    ).toThrow(/base64|firestore/i);

    expect(
      libraryItemInputSchema.safeParse({
        title: "Bad HTTP link",
        kind: "link",
        url: "http://example.com/insecure",
        storageType: "link",
      }).success,
    ).toBe(false);
  });

  it("stores binary files in local adapter and emits device-local sync notice", async () => {
    const store = new Map<string, LocalBinaryRecord>();
    const fakeAdapter: LibraryBinaryStorage = {
      kind: "indexeddb",
      syncsAcrossDevices: false,
      notice: LOCAL_ONLY_STORAGE_NOTICE,
      async saveBlob(uid, file, fileName, mimeType) {
        const record: LocalBinaryRecord = {
          id: "blob_123",
          uid,
          fileName,
          mimeType: mimeType || "image/png",
          size: file.size,
          blob: file,
          createdAt: new Date().toISOString(),
        };
        store.set(record.id, record);
        return record;
      },
      async getBlob(uid, id) {
        const rec = store.get(id);
        return rec && rec.uid === uid ? rec : null;
      },
      async deleteBlob(uid, id) {
        const rec = store.get(id);
        if (rec && rec.uid === uid) store.delete(id);
      },
      async listBlobIds(uid) {
        return [...store.values()].filter((r) => r.uid === uid).map((r) => r.id);
      },
      async createObjectUrl() {
        return null;
      },
    };

    const file = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const prepared = await prepareLocalBinaryLibraryItem("user-1", {
      file,
      title: "diagram.png",
      kind: "image",
      storage: fakeAdapter,
    });

    expect(prepared.storageType).toBe("local-cache");
    expect(prepared.url).toBe("");
    expect(prepared.localBlobId).toBe("blob_123");
    expect(prepared.byteSize).toBe(4);
    expect(prepared.syncNotice).toBe(LOCAL_ONLY_STORAGE_NOTICE);
    expect(await fakeAdapter.getBlob("user-2", "blob_123")).toBeNull();
  });
});

describe("Stage 3A server-side Firestore REST client", () => {
  it("encodes and decodes Firestore REST values cleanly", () => {
    const dt = new Date("2027-01-01T12:00:00.000Z");
    const encoded = encodeFirestoreValue({
      str: "hello",
      int: 42,
      dbl: 3.14,
      bool: true,
      nil: null,
      dt,
      arr: ["a", 2],
      nested: { ok: true },
    });
    expect(encoded).toHaveProperty("mapValue");

    const decoded = decodeFirestoreDoc({
      name: "projects/buddyx-e63c9/databases/(default)/documents/users/u1/memories/m1",
      fields: "mapValue" in encoded ? (encoded.mapValue.fields ?? {}) : {},
      createTime: "2027-01-01T12:00:00Z",
    });
    expect(decoded.id).toBe("m1");
    expect(decoded.data).toEqual({
      str: "hello",
      int: 42,
      dbl: 3.14,
      bool: true,
      nil: null,
      dt: "2027-01-01T12:00:00.000Z",
      arr: ["a", 2],
      nested: { ok: true },
    });
  });

  it("enforces owner-only paths and forwards the verified Bearer ID token", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const client = createFirestoreServerClient({
      uid: "owner-uid",
      idToken: "verified-id-token",
      projectId: "buddyx-e63c9",
      databaseId: "ai-studio-buddyxbrainstudi-7fc91fe5-b0dc-4b99-a44e-1ae10ab715d5",
      fetchImpl: fetchMock,
    });

    await expect(client.getDoc("users/other-uid/memories/m1")).rejects.toThrow(/forbidden/i);
    expect(fetchMock).not.toHaveBeenCalled();

    const missing = await client.getDoc(client.userPath("memories", "m1"));
    expect(missing).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain(
      "https://firestore.googleapis.com/v1/projects/buddyx-e63c9/databases/ai-studio-buddyxbrainstudi-7fc91fe5-b0dc-4b99-a44e-1ae10ab715d5/documents/users/owner-uid/memories/m1",
    );
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer verified-id-token");
  });

  it("builds structured queries and merge PATCH update masks properly", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith(":runQuery")) {
        return new Response(
          JSON.stringify([
            {
              document: {
                name: "projects/buddyx-e63c9/databases/(default)/documents/users/owner-uid/reminders/r1",
                fields: {
                  title: { stringValue: "Stretch" },
                  done: { booleanValue: false },
                },
              },
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          name: "projects/buddyx-e63c9/databases/(default)/documents/users/owner-uid/reminders/r1",
          fields: { done: { booleanValue: true } },
        }),
        { status: 200 },
      );
    });

    const client = createFirestoreServerClient({
      uid: "owner-uid",
      idToken: "token-abc",
      projectId: "buddyx-e63c9",
      fetchImpl: fetchMock,
    });

    const rows = await client.runQuery<{ title: string; done: boolean }>({
      collectionId: "reminders",
      filters: [
        { field: "done", op: "EQUAL", value: false },
        { field: "title", op: "EQUAL", value: "Stretch" },
      ],
      orderBy: [{ field: "dueAt", direction: "ASCENDING" }],
      limit: 10,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data.title).toBe("Stretch");

    await client.setDoc(client.userPath("reminders", "r1"), { done: true }, { merge: true });
    const [patchUrl, patchInit] = fetchMock.mock.calls[1]!;
    expect(String(patchUrl)).toContain("updateMask.fieldPaths=done");
    expect(patchInit?.method).toBe("PATCH");
  });

  it("refuses construction without uid or idToken", () => {
    expect(() =>
      createFirestoreServerClient({ uid: "", idToken: "t", projectId: "buddyx-e63c9" }),
    ).toThrow(/UID/i);
    expect(() =>
      createFirestoreServerClient({ uid: "u", idToken: "", projectId: "buddyx-e63c9" }),
    ).toThrow(/ID token/i);
  });
});
