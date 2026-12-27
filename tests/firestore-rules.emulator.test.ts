import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from "firebase/firestore";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { defaultSettings, mergeWorkspaceSettings } from "@/lib/workspace";

const PROJECT_ID = "buddyx-e63c9";
const RULES_PATH = resolve(process.cwd(), "firestore.rules");

const ALICE_UID = "alice_uid_001";
const ALICE_EMAIL = "alice@example.com";
const BOB_UID = "bob_uid_002";
const BOB_EMAIL = "bob@example.com";

const EXISTING_CREATED_AT = Timestamp.fromDate(new Date("2026-12-01T10:00:00.000Z"));
const EXISTING_UPDATED_AT = Timestamp.fromDate(new Date("2026-12-10T10:00:00.000Z"));
const ARBITRARY_CLIENT_TS = Timestamp.fromDate(new Date("2025-01-01T00:00:00.000Z"));

function parseEmulatorHost(): { host: string; port: number } {
  const raw = process.env["FIRESTORE_EMULATOR_HOST"]?.trim();
  if (!raw) return { host: "127.0.0.1", port: 8080 };
  const idx = raw.lastIndexOf(":");
  if (idx <= 0) return { host: raw, port: 8080 };
  const host = raw.slice(0, idx);
  const port = Number(raw.slice(idx + 1));
  return { host, port: Number.isFinite(port) ? port : 8080 };
}

function buildRealisticProfile(uid: string, email: string) {
  return {
    uid,
    email,
    name: uid === ALICE_UID ? "Alice Rahman" : "Bob Patel",
    nickname: uid === ALICE_UID ? "Alice" : "Bob",
    photoURL: "https://example.com/avatar.png",
    providers: ["google.com"],
    createdAt: EXISTING_CREATED_AT,
    updatedAt: EXISTING_UPDATED_AT,
    lastLoginAt: EXISTING_UPDATED_AT,
  };
}

function buildRealisticWorkspaceSettings(uid: string) {
  const current = mergeWorkspaceSettings(defaultSettings, {
    theme: "ocean",
    compact: true,
    robotVolume: 72,
    userInfo: {
      className: "Grade 11",
      school: "BuddyX High",
      goals: "Finish calculus exam prep",
      preferredLanguage: "en",
      onboardingDone: true,
    },
    aiCalibration: {
      alarmLeadMinutes: 10,
      adviceNotes: ["Prefer concise bullet explanations"],
      universalRules: ["Use metric units"],
    },
  });
  return {
    uid,
    settings: current,
    versions: [defaultSettings],
    updatedAt: EXISTING_UPDATED_AT,
  };
}

describe("BuddyX Firestore Security Rules (Real Emulator Verification)", () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { host, port } = parseEmulatorHost();
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, "utf8"),
        host,
        port,
      },
    });
  });

  afterEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  async function seedExistingDocs() {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users", ALICE_UID), buildRealisticProfile(ALICE_UID, ALICE_EMAIL));
      await setDoc(
        doc(db, "users", ALICE_UID, "workspace", "settings"),
        buildRealisticWorkspaceSettings(ALICE_UID),
      );
      await setDoc(doc(db, "users", ALICE_UID, "topics", "topic_1"), {
        uid: ALICE_UID,
        title: "Physics Revision",
        createdAt: EXISTING_CREATED_AT,
        updatedAt: EXISTING_UPDATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "messages", "msg_1"), {
        uid: ALICE_UID,
        topicId: "topic_1",
        role: "user",
        content: "Explain Newton's second law",
        createdAt: EXISTING_CREATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "memories", "mem_1"), {
        uid: ALICE_UID,
        content: "[PERMANENT] Prefers step-by-step math proofs",
        tag: "PERMANENT",
        contentLower: "[permanent] prefers step-by-step math proofs",
        createdAt: EXISTING_CREATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "reminders", "rem_1"), {
        uid: ALICE_UID,
        title: "Evening study session",
        dueAt: Timestamp.fromDate(new Date("2026-12-28T18:00:00.000Z")),
        done: false,
        recurrence: "daily",
        createdAt: EXISTING_CREATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "plannerTasks", "task_1"), {
        uid: ALICE_UID,
        title: "Review chapter 4 flashcards",
        day: "2026-12-28",
        done: false,
        createdAt: EXISTING_CREATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "flashcards", "card_1"), {
        uid: ALICE_UID,
        subject: "Physics",
        question: "What is F = ma?",
        answer: "Force equals mass times acceleration.",
        createdAt: EXISTING_CREATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "folders", "f_notes_12345678"), {
        uid: ALICE_UID,
        name: "Notes",
        nameLower: "notes",
        createdAt: EXISTING_CREATED_AT,
      });
      await setDoc(doc(db, "users", ALICE_UID, "libraryItems", "lib_1"), {
        uid: ALICE_UID,
        folderId: "f_notes_12345678",
        title: "Kinematics Summary",
        kind: "note",
        content: "v = u + at",
        url: "",
        storageType: "text",
        localBlobId: null,
        mimeType: null,
        byteSize: null,
        createdAt: EXISTING_CREATED_AT,
      });
    });
  }

  function aliceDb() {
    return testEnv
      .authenticatedContext(ALICE_UID, { email: ALICE_EMAIL, email_verified: true })
      .firestore();
  }

  function bobDb() {
    return testEnv
      .authenticatedContext(BOB_UID, { email: BOB_EMAIL, email_verified: true })
      .firestore();
  }

  function anonDb() {
    return testEnv.unauthenticatedContext().firestore();
  }

  it("denies all unauthenticated reads, writes, lists, and deletes", async () => {
    await seedExistingDocs();
    const db = anonDb();

    await assertFails(getDoc(doc(db, "users", ALICE_UID)));
    await assertFails(getDocs(collection(db, "users")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "workspace", "settings")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "topics", "topic_1")));
    await assertFails(getDocs(collection(db, "users", ALICE_UID, "topics")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "messages", "msg_1")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "memories", "mem_1")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "reminders", "rem_1")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "plannerTasks", "task_1")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "flashcards", "card_1")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "folders", "f_notes_12345678")));
    await assertFails(getDoc(doc(db, "users", ALICE_UID, "libraryItems", "lib_1")));
    await assertFails(
      setDoc(doc(db, "users", ALICE_UID), {
        uid: ALICE_UID,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(deleteDoc(doc(db, "users", ALICE_UID, "topics", "topic_1")));
    await assertFails(getDoc(doc(db, "publicConfig", "anything")));
  });

  it("allows users to read and write their own documents while blocking collection enumeration and profile deletes", async () => {
    await seedExistingDocs();
    const db = aliceDb();

    const profileSnap = await assertSucceeds(getDoc(doc(db, "users", ALICE_UID)));
    expect(profileSnap.data()?.["name"]).toBe("Alice Rahman");

    // Enumeration of /users and /workspace is blocked even for signed-in users.
    await assertFails(getDocs(collection(db, "users")));
    await assertFails(getDocs(collection(db, "users", ALICE_UID, "workspace")));

    // Profile and workspace settings cannot be deleted by clients.
    await assertFails(deleteDoc(doc(db, "users", ALICE_UID)));
    await assertFails(deleteDoc(doc(db, "users", ALICE_UID, "workspace", "settings")));

    // Default-deny catches any unlisted top-level collection.
    await assertFails(getDoc(doc(db, "otherCollection", "doc_1")));
    await assertFails(setDoc(doc(db, "otherCollection", "doc_1"), { ok: true }));

    // Valid reads across owner subcollections.
    await assertSucceeds(getDoc(doc(db, "users", ALICE_UID, "workspace", "settings")));
    await assertSucceeds(getDocs(collection(db, "users", ALICE_UID, "topics")));
    await assertSucceeds(getDoc(doc(db, "users", ALICE_UID, "messages", "msg_1")));
    await assertSucceeds(getDoc(doc(db, "users", ALICE_UID, "reminders", "rem_1")));
    await assertSucceeds(getDoc(doc(db, "users", ALICE_UID, "libraryItems", "lib_1")));

    // Valid creates matching firestore-data.ts payloads.
    await assertSucceeds(
      setDoc(doc(db, "users", ALICE_UID, "topics", "topic_2"), {
        uid: ALICE_UID,
        title: "Calculus Review",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      setDoc(doc(db, "users", ALICE_UID, "messages", "msg_2"), {
        uid: ALICE_UID,
        topicId: "topic_2",
        role: "assistant",
        content: "Let's review derivatives.",
        createdAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      setDoc(doc(db, "users", ALICE_UID, "libraryItems", "lib_link"), {
        uid: ALICE_UID,
        folderId: null,
        title: "Reference",
        kind: "link",
        content: "",
        url: "https://example.com/guide",
        storageType: "link",
        localBlobId: null,
        mimeType: null,
        byteSize: null,
        createdAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      setDoc(doc(db, "users", ALICE_UID, "libraryItems", "lib_local"), {
        uid: ALICE_UID,
        folderId: null,
        title: "Diagram.png",
        kind: "image",
        content: "",
        url: "",
        storageType: "local-cache",
        localBlobId: "blob_001",
        mimeType: "image/png",
        byteSize: 2048,
        createdAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(deleteDoc(doc(db, "users", ALICE_UID, "messages", "msg_1")));
  });

  it("denies users from accessing or spoofing another user's documents", async () => {
    await seedExistingDocs();
    const bob = bobDb();

    await assertFails(getDoc(doc(bob, "users", ALICE_UID)));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "workspace", "settings")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "topics", "topic_1")));
    await assertFails(getDocs(collection(bob, "users", ALICE_UID, "topics")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "messages", "msg_1")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "memories", "mem_1")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "reminders", "rem_1")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "plannerTasks", "task_1")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "flashcards", "card_1")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "folders", "f_notes_12345678")));
    await assertFails(getDoc(doc(bob, "users", ALICE_UID, "libraryItems", "lib_1")));

    await assertFails(
      setDoc(
        doc(bob, "users", ALICE_UID),
        { uid: ALICE_UID, name: "Hacked", updatedAt: serverTimestamp() },
        { merge: true },
      ),
    );
    await assertFails(
      updateDoc(doc(bob, "users", ALICE_UID, "topics", "topic_1"), {
        title: "Hacked",
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(deleteDoc(doc(bob, "users", ALICE_UID, "topics", "topic_1")));

    // Bob cannot write Alice's UID inside Bob's own namespace.
    await assertFails(
      setDoc(doc(bob, "users", BOB_UID, "topics", "spoof"), {
        uid: ALICE_UID,
        title: "Spoofed owner",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it("blocks clients from writing isAdmin, role, accountStatus, or emailVerified on profiles", async () => {
    await seedExistingDocs();
    const alice = aliceDb();
    const bob = bobDb();

    for (const forbiddenField of [
      { isAdmin: true },
      { role: "admin" },
      { accountStatus: "verified" },
      { emailVerified: true },
    ]) {
      // Blocked on create (Bob has no profile yet).
      await assertFails(
        setDoc(doc(bob, "users", BOB_UID), {
          uid: BOB_UID,
          email: BOB_EMAIL,
          name: "Bob",
          ...forbiddenField,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        }),
      );

      // Blocked on update of realistic existing profile (Alice).
      await assertFails(
        setDoc(
          doc(alice, "users", ALICE_UID),
          {
            ...forbiddenField,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        ),
      );
    }

    // Also blocks spoofing another email or non-HTTPS photoURL.
    await assertFails(
      setDoc(
        doc(alice, "users", ALICE_UID),
        { email: "admin@buddyx.app", updatedAt: serverTimestamp() },
        { merge: true },
      ),
    );
    await assertFails(
      setDoc(
        doc(alice, "users", ALICE_UID),
        { photoURL: "javascript:alert(1)", updatedAt: serverTimestamp() },
        { merge: true },
      ),
    );
  });

  it("prevents changing, removing, or late-injecting client-chosen createdAt and immutable fields", async () => {
    await seedExistingDocs();
    const alice = aliceDb();
    const bob = bobDb();

    // Existing profile createdAt cannot be altered to client timestamp, serverTimestamp(), or deleted.
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        createdAt: ARBITRARY_CLIENT_TS,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        createdAt: deleteField(),
        updatedAt: serverTimestamp(),
      }),
    );

    // Existing profile uid cannot be changed or removed.
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        uid: BOB_UID,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        uid: deleteField(),
        updatedAt: serverTimestamp(),
      }),
    );

    // Existing subcollection createdAt and message topicId cannot be changed or removed.
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID, "topics", "topic_1"), {
        createdAt: ARBITRARY_CLIENT_TS,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID, "topics", "topic_1"), {
        createdAt: deleteField(),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID, "messages", "msg_1"), {
        topicId: "topic_2",
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID, "messages", "msg_1"), {
        createdAt: deleteField(),
      }),
    );

    // Existing profile without createdAt cannot have a client-chosen createdAt injected later.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), "users", BOB_UID), {
        uid: BOB_UID,
        email: BOB_EMAIL,
        name: "Bob",
        nickname: "Bob",
        photoURL: null,
        providers: ["google.com"],
        updatedAt: EXISTING_UPDATED_AT,
      });
    });

    await assertFails(
      updateDoc(doc(bob, "users", BOB_UID), {
        createdAt: ARBITRARY_CLIENT_TS,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      updateDoc(doc(bob, "users", BOB_UID), {
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it("rejects arbitrary client timestamps on create and update", async () => {
    await seedExistingDocs();
    const alice = aliceDb();
    const bob = bobDb();

    // Profile create rejects client timestamps for createdAt, updatedAt, and lastLoginAt.
    await assertFails(
      setDoc(doc(bob, "users", BOB_UID), {
        uid: BOB_UID,
        email: BOB_EMAIL,
        createdAt: ARBITRARY_CLIENT_TS,
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      }),
    );
    await assertFails(
      setDoc(doc(bob, "users", BOB_UID), {
        uid: BOB_UID,
        email: BOB_EMAIL,
        createdAt: serverTimestamp(),
        updatedAt: ARBITRARY_CLIENT_TS,
        lastLoginAt: serverTimestamp(),
      }),
    );
    await assertFails(
      setDoc(doc(bob, "users", BOB_UID), {
        uid: BOB_UID,
        email: BOB_EMAIL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastLoginAt: ARBITRARY_CLIENT_TS,
      }),
    );

    // Profile update rejects client updatedAt / lastLoginAt and missing updatedAt.
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        nickname: "Ali",
        updatedAt: ARBITRARY_CLIENT_TS,
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        lastLoginAt: ARBITRARY_CLIENT_TS,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID), {
        nickname: "Ali",
      }),
    );

    // Workspace settings update rejects client updatedAt.
    await assertFails(
      setDoc(doc(alice, "users", ALICE_UID, "workspace", "settings"), {
        uid: ALICE_UID,
        settings: defaultSettings,
        versions: [],
        updatedAt: ARBITRARY_CLIENT_TS,
      }),
    );

    // Topics and messages reject client timestamps.
    await assertFails(
      setDoc(doc(alice, "users", ALICE_UID, "topics", "topic_bad"), {
        uid: ALICE_UID,
        title: "Bad ts",
        createdAt: ARBITRARY_CLIENT_TS,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(alice, "users", ALICE_UID, "topics", "topic_1"), {
        title: "Bad update ts",
        updatedAt: ARBITRARY_CLIENT_TS,
      }),
    );
    await assertFails(
      setDoc(doc(alice, "users", ALICE_UID, "messages", "msg_bad"), {
        uid: ALICE_UID,
        topicId: "topic_1",
        role: "user",
        content: "Bad ts",
        createdAt: ARBITRARY_CLIENT_TS,
      }),
    );
  });

  it("allows valid profile create and update operations matching firebase-profile.ts", async () => {
    await seedExistingDocs();
    const alice = aliceDb();
    const bob = bobDb();

    // Matches ensureUserProfile create payload.
    await assertSucceeds(
      setDoc(doc(bob, "users", BOB_UID), {
        uid: BOB_UID,
        email: BOB_EMAIL,
        name: "Bob Patel",
        nickname: "Bob",
        photoURL: "https://example.com/bob.png",
        providers: ["google.com"],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      }),
    );

    // Matches ensureUserProfile merge update payload on existing profile.
    await assertSucceeds(
      setDoc(
        doc(alice, "users", ALICE_UID),
        {
          uid: ALICE_UID,
          email: ALICE_EMAIL,
          name: "Alice R.",
          nickname: "Alice",
          photoURL: "https://example.com/alice-new.png",
          providers: ["google.com"],
          updatedAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        },
        { merge: true },
      ),
    );

    // Matches updateUserProfile merge update payload (preserves createdAt and lastLoginAt).
    await assertSucceeds(
      setDoc(
        doc(alice, "users", ALICE_UID),
        {
          uid: ALICE_UID,
          name: "Alice Updated",
          nickname: "Ali",
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ),
    );
  });

  it("allows valid workspace settings updates and rejects invalid nested settings", async () => {
    await seedExistingDocs();
    const alice = aliceDb();
    const settingsRef = doc(alice, "users", ALICE_UID, "workspace", "settings");

    // Matches saveWorkspaceSettings on realistic existing document.
    const nextSettings = mergeWorkspaceSettings(defaultSettings, {
      theme: "forest",
      robotVolume: 65,
      voiceTuning: { speed: 1.15, pitchOffset: 0.1, warmth: 60 },
      focusStreak: { totalSessions: 5, currentStreak: 3, lastFocusDate: "2026-12-27" },
    });
    await assertSucceeds(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: nextSettings,
        versions: [defaultSettings],
        updatedAt: serverTimestamp(),
      }),
    );

    // Matches undoWorkspaceSettings restoring previous entry.
    await assertSucceeds(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: defaultSettings,
        versions: [],
        updatedAt: serverTimestamp(),
      }),
    );

    // Rejects unknown top-level key in settings.
    await assertFails(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: { ...defaultSettings, injectedFlag: true },
        versions: [],
        updatedAt: serverTimestamp(),
      }),
    );

    // Rejects invalid nested voiceTuning.speed.
    await assertFails(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: {
          ...defaultSettings,
          voiceTuning: { speed: 2.5, pitchOffset: 0, warmth: 50 },
        },
        versions: [],
        updatedAt: serverTimestamp(),
      }),
    );

    // Rejects negative focusStreak.totalSessions.
    await assertFails(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: {
          ...defaultSettings,
          focusStreak: { totalSessions: -1, currentStreak: 0, lastFocusDate: "" },
        },
        versions: [],
        updatedAt: serverTimestamp(),
      }),
    );

    // Rejects invalid aiCalibration.alarmLeadMinutes.
    await assertFails(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: {
          ...defaultSettings,
          aiCalibration: { alarmLeadMinutes: 180, adviceNotes: [], universalRules: [] },
        },
        versions: [],
        updatedAt: serverTimestamp(),
      }),
    );

    // Rejects non-boolean userInfo.onboardingDone.
    await assertFails(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: {
          ...defaultSettings,
          userInfo: { ...defaultSettings.userInfo, onboardingDone: "yes" },
        },
        versions: [],
        updatedAt: serverTimestamp(),
      }),
    );

    // Rejects versions > 10.
    await assertFails(
      setDoc(settingsRef, {
        uid: ALICE_UID,
        settings: defaultSettings,
        versions: Array.from({ length: 11 }, () => defaultSettings),
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it("enforces Library storage invariants and blocks inline data URLs", async () => {
    await seedExistingDocs();
    const alice = aliceDb();

    // Rejects text item with URL.
    await assertFails(
      setDoc(doc(alice, "users", ALICE_UID, "libraryItems", "bad_1"), {
        uid: ALICE_UID,
        folderId: null,
        title: "Bad text",
        kind: "note",
        content: "hi",
        url: "https://example.com",
        storageType: "text",
        localBlobId: null,
        mimeType: null,
        byteSize: null,
        createdAt: serverTimestamp(),
      }),
    );

    // Rejects link item with data: URL.
    await assertFails(
      setDoc(doc(alice, "users", ALICE_UID, "libraryItems", "bad_2"), {
        uid: ALICE_UID,
        folderId: null,
        title: "Bad data url",
        kind: "image",
        content: "",
        url: "data:image/png;base64,iVBORw0KGgo=",
        storageType: "link",
        localBlobId: null,
        mimeType: "image/png",
        byteSize: 100,
        createdAt: serverTimestamp(),
      }),
    );

    // Rejects local-cache item missing localBlobId.
    await assertFails(
      setDoc(doc(alice, "users", ALICE_UID, "libraryItems", "bad_3"), {
        uid: ALICE_UID,
        folderId: null,
        title: "Bad local",
        kind: "image",
        content: "",
        url: "",
        storageType: "local-cache",
        localBlobId: null,
        mimeType: "image/png",
        byteSize: 100,
        createdAt: serverTimestamp(),
      }),
    );
  });
});
