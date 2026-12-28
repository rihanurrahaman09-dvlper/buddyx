import {
  createDocumentId,
  deriveMemoryFields,
  FIRESTORE_COLLECTION_PATHS as P,
  FIRESTORE_LIMITS,
  isInlineDataUrl,
  normalizeFolderId,
  normalizeFolderName,
  type ChatMessageRole,
  type LibraryItemKind,
  type LibraryStorageType,
  type ReminderRecurrence,
} from "./firestore-types";
import type { DecodedFirestoreDoc, FirestoreServerClient } from "./firestore.server";
import { defaultSettings, safeMediaUrl, settingsSchema, type WorkspaceSettings } from "./workspace";

/**
 * Server-side typed Firestore repository + strictly scoped compat adapter
 * backed exclusively by the caller's verified Firebase ID token via
 * `FirestoreServerClient` (no Admin SDK keys, no Supabase dependency).
 */

export type FirestoreTableName =
  | "profiles"
  | "workspace_settings"
  | "topics"
  | "messages"
  | "memories"
  | "reminders"
  | "planner_tasks"
  | "flashcards"
  | "folders"
  | "library_items";

const ALLOWED_TABLES = new Set<string>([
  "profiles",
  "workspace_settings",
  "topics",
  "messages",
  "memories",
  "reminders",
  "planner_tasks",
  "flashcards",
  "folders",
  "library_items",
]);

function assertTable(table: string): asserts table is FirestoreTableName {
  if (!ALLOWED_TABLES.has(table)) {
    throw new Error(`Unsupported Firestore table mapping: "${table}".`);
  }
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asIso(v: unknown, fallback = new Date().toISOString()): string {
  if (typeof v === "string" && v.length > 0) return v;
  if (v instanceof Date) return v.toISOString();
  return fallback;
}

function toSafeHttpsOrEmpty(rawUrl: unknown): string {
  const s = asString(rawUrl).trim();
  if (!s) return "";
  if (isInlineDataUrl(s)) {
    throw new Error(
      "Inline binary files cannot be stored in Firestore on the Spark/free plan. Save binary files locally in the Library page.",
    );
  }
  const checked = safeMediaUrl(s);
  if (!checked || !/^https:\/\//i.test(checked)) {
    throw new Error("Only HTTPS URLs can be stored in Firestore library items.");
  }
  return checked.slice(0, FIRESTORE_LIMITS.maxLibraryUrlChars);
}

function normalizeRowForTable(
  uid: string,
  table: FirestoreTableName,
  doc: DecodedFirestoreDoc,
): Record<string, unknown> {
  const d = doc.data;
  const fallbackIso = doc.updateTime || doc.createTime || new Date().toISOString();
  switch (table) {
    case "profiles":
      return {
        id: uid,
        email: typeof d["email"] === "string" ? d["email"] : null,
        name: asString(d["name"]),
        nickname: asString(d["nickname"]),
        avatar_url: typeof d["photoURL"] === "string" ? d["photoURL"] : null,
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
        updated_at: asIso(d["updatedAt"], fallbackIso),
      };
    case "workspace_settings":
      return {
        user_id: uid,
        settings: d["settings"] ?? defaultSettings,
        versions: Array.isArray(d["versions"]) ? d["versions"] : [],
        updated_at: asIso(d["updatedAt"], fallbackIso),
      };
    case "topics":
      return {
        id: doc.id,
        user_id: uid,
        title: asString(d["title"], "Untitled"),
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
        updated_at: asIso(d["updatedAt"], fallbackIso),
      };
    case "messages":
      return {
        id: doc.id,
        user_id: uid,
        topic_id: asString(d["topicId"]),
        role:
          d["role"] === "user" || d["role"] === "assistant" || d["role"] === "system"
            ? d["role"]
            : "user",
        content: asString(d["content"]),
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
    case "memories":
      return {
        id: doc.id,
        user_id: uid,
        content: asString(d["content"]),
        tag: asString(d["tag"], "GENERAL"),
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
    case "reminders":
      return {
        id: doc.id,
        user_id: uid,
        title: asString(d["title"]),
        due_at: asIso(d["dueAt"], fallbackIso),
        done: asBool(d["done"], false),
        recurrence:
          d["recurrence"] === "daily" || d["recurrence"] === "weekly" ? d["recurrence"] : "once",
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
    case "planner_tasks":
      return {
        id: doc.id,
        user_id: uid,
        title: asString(d["title"]),
        day: asString(d["day"]),
        done: asBool(d["done"], false),
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
    case "flashcards":
      return {
        id: doc.id,
        user_id: uid,
        subject: asString(d["subject"], "General"),
        question: asString(d["question"]),
        answer: asString(d["answer"]),
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
    case "folders":
      return {
        id: doc.id,
        user_id: uid,
        name: asString(d["name"], "Folder"),
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
    case "library_items":
      return {
        id: doc.id,
        user_id: uid,
        folder_id: typeof d["folderId"] === "string" ? d["folderId"] : null,
        title: asString(d["title"]),
        kind:
          d["kind"] === "image" ||
          d["kind"] === "note" ||
          d["kind"] === "video" ||
          d["kind"] === "music" ||
          d["kind"] === "link"
            ? d["kind"]
            : "note",
        content: asString(d["content"]),
        url: asString(d["url"]),
        storage_type: asString(d["storageType"], d["url"] ? "link" : "text"),
        local_blob_id: typeof d["localBlobId"] === "string" ? d["localBlobId"] : null,
        mime_type: typeof d["mimeType"] === "string" ? d["mimeType"] : null,
        byte_size: typeof d["byteSize"] === "number" ? d["byteSize"] : null,
        created_at: asIso(d["createdAt"], doc.createTime || fallbackIso),
      };
  }
}

function collectionIdForTable(table: FirestoreTableName): string {
  switch (table) {
    case "topics":
      return P.topics;
    case "messages":
      return P.messages;
    case "memories":
      return P.memories;
    case "reminders":
      return P.reminders;
    case "planner_tasks":
      return P.plannerTasks;
    case "flashcards":
      return P.flashcards;
    case "folders":
      return P.folders;
    case "library_items":
      return P.libraryItems;
    default:
      throw new Error(`Table "${table}" is a single-document path, not a subcollection.`);
  }
}

function mapColumnToFirestoreField(table: FirestoreTableName, col: string): string {
  if (col === "user_id") return "uid";
  if (col === "created_at") return "createdAt";
  if (col === "updated_at") return "updatedAt";
  if (table === "messages" && col === "topic_id") return "topicId";
  if (table === "reminders" && col === "due_at") return "dueAt";
  if (table === "library_items" && col === "folder_id") return "folderId";
  if (table === "profiles" && col === "avatar_url") return "photoURL";
  return col;
}

function assertRowOwner(
  uid: string,
  row: Record<string, unknown>,
  key: "user_id" | "id" = "user_id",
) {
  const provided = row[key];
  if (provided !== undefined && provided !== null && String(provided) !== uid) {
    throw new Error(`Forbidden Firestore write: attempted cross-user access for ${key}.`);
  }
}

function buildInsertPayload(
  uid: string,
  table: FirestoreTableName,
  raw: Record<string, unknown>,
): { id: string; path: string; data: Record<string, unknown>; serverTimestamps: string[] } {
  const colId = collectionIdForTable(table);
  switch (table) {
    case "topics": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      const title =
        asString(raw["title"], "Untitled").trim().slice(0, FIRESTORE_LIMITS.maxTopicTitleChars) ||
        "Untitled";
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: { uid, title },
        serverTimestamps: ["createdAt", "updatedAt"],
      };
    }
    case "messages": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      const role: ChatMessageRole =
        raw["role"] === "user" || raw["role"] === "assistant" || raw["role"] === "system"
          ? raw["role"]
          : "user";
      const topicId = asString(raw["topic_id"] ?? raw["topicId"]).trim();
      const content = asString(raw["content"]).slice(0, FIRESTORE_LIMITS.maxMessageContentChars);
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: { uid, topicId, role, content },
        serverTimestamps: ["createdAt"],
      };
    }
    case "memories": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      const derived = deriveMemoryFields(asString(raw["content"]));
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: {
          uid,
          content: derived.content,
          tag: derived.tag,
          contentLower: derived.contentLower,
        },
        serverTimestamps: ["createdAt"],
      };
    }
    case "reminders": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      const title = asString(raw["title"]).trim().slice(0, FIRESTORE_LIMITS.maxReminderTitleChars);
      const dueMs = Date.parse(asString(raw["due_at"] ?? raw["dueAt"]));
      if (!Number.isFinite(dueMs)) throw new Error("Invalid reminder due date.");
      const recurrence: ReminderRecurrence =
        raw["recurrence"] === "daily" || raw["recurrence"] === "weekly"
          ? raw["recurrence"]
          : "once";
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: { uid, title, dueAt: new Date(dueMs), done: asBool(raw["done"], false), recurrence },
        serverTimestamps: ["createdAt"],
      };
    }
    case "planner_tasks": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      const title = asString(raw["title"]).trim().slice(0, FIRESTORE_LIMITS.maxTaskTitleChars);
      const day = asString(raw["day"]).trim();
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: { uid, title, day, done: asBool(raw["done"], false) },
        serverTimestamps: ["createdAt"],
      };
    }
    case "flashcards": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: {
          uid,
          subject:
            asString(raw["subject"], "General")
              .trim()
              .slice(0, FIRESTORE_LIMITS.maxFlashcardSubjectChars) || "General",
          question: asString(raw["question"])
            .trim()
            .slice(0, FIRESTORE_LIMITS.maxFlashcardQuestionChars),
          answer: asString(raw["answer"]).trim().slice(0, FIRESTORE_LIMITS.maxFlashcardAnswerChars),
        },
        serverTimestamps: ["createdAt"],
      };
    }
    case "folders": {
      assertRowOwner(uid, raw);
      const name = asString(raw["name"]).trim().slice(0, FIRESTORE_LIMITS.maxFolderNameChars);
      if (!name) throw new Error("Folder name is required.");
      const id = normalizeFolderId(name);
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: { uid, name, nameLower: normalizeFolderName(name) },
        serverTimestamps: ["createdAt"],
      };
    }
    case "library_items": {
      assertRowOwner(uid, raw);
      const id = createDocumentId();
      const rawUrl = toSafeHttpsOrEmpty(raw["url"]);
      const kind: LibraryItemKind =
        raw["kind"] === "image" ||
        raw["kind"] === "note" ||
        raw["kind"] === "video" ||
        raw["kind"] === "music" ||
        raw["kind"] === "link"
          ? raw["kind"]
          : rawUrl
            ? "link"
            : "note";
      const storageType: LibraryStorageType = rawUrl ? "link" : "text";
      const folderId = asString(raw["folder_id"] ?? raw["folderId"]).trim() || null;
      return {
        id,
        path: `${P.users}/${uid}/${colId}/${id}`,
        data: {
          uid,
          folderId,
          title:
            asString(raw["title"]).trim().slice(0, FIRESTORE_LIMITS.maxLibraryTitleChars) ||
            "Untitled",
          kind,
          content: asString(raw["content"]).slice(0, FIRESTORE_LIMITS.maxLibraryContentChars),
          url: rawUrl,
          storageType,
          localBlobId: null,
          mimeType: null,
          byteSize: null,
        },
        serverTimestamps: ["createdAt"],
      };
    }
    default:
      throw new Error(`Use upsert for table "${table}".`);
  }
}

export interface ServerCompatResult<T = Record<string, unknown>[]> {
  data: T | null;
  error: (Error & { code?: string }) | null;
}

type FilterSpec =
  | { kind: "eq"; column: string; value: unknown }
  | { kind: "neq"; column: string; value: unknown }
  | { kind: "in"; column: string; values: unknown[] }
  | { kind: "ilike"; column: string; pattern: string }
  | { kind: "gte"; column: string; value: unknown }
  | { kind: "lte"; column: string; value: unknown };

type OrderSpec = { column: string; ascending: boolean };

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const sa = String(a);
  const sb = String(b);
  const da = Date.parse(sa);
  const db = Date.parse(sb);
  if (sa.includes("T") && sb.includes("T") && Number.isFinite(da) && Number.isFinite(db)) {
    return da - db;
  }
  return sa.localeCompare(sb);
}

function matchesIlike(value: unknown, pattern: string): boolean {
  const hay = String(value ?? "").toLowerCase();
  const escaped = pattern
    .toLowerCase()
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/%/g, ".*")
    .replace(/_/g, ".");
  return new RegExp(`^${escaped}$`, "i").test(hay);
}

function applyRowFilters(
  rows: Record<string, unknown>[],
  filters: FilterSpec[],
): Record<string, unknown>[] {
  return rows.filter((row) => {
    for (const f of filters) {
      const val = row[f.column];
      switch (f.kind) {
        case "eq":
          if (val !== f.value) return false;
          break;
        case "neq":
          if (val === f.value) return false;
          break;
        case "in":
          if (!f.values.includes(val)) return false;
          break;
        case "ilike":
          if (!matchesIlike(val, f.pattern)) return false;
          break;
        case "gte":
          if (compareValues(val, f.value) < 0) return false;
          break;
        case "lte":
          if (compareValues(val, f.value) > 0) return false;
          break;
      }
    }
    return true;
  });
}

function pickColumns(row: Record<string, unknown>, columns?: string): Record<string, unknown> {
  if (!columns || columns.trim() === "*") return row;
  const keys = columns
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  if (keys.length === 0) return row;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (k in row) out[k] = row[k];
  }
  return out;
}

// Untyped query-builder result matches the legacy PostgREST surface consumed by server callers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CompatData = any;

class FirestoreCompatQueryBuilder implements PromiseLike<ServerCompatResult<CompatData>> {
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private selectCols = "*";
  private payload: unknown = null;
  private filters: FilterSpec[] = [];
  private orders: OrderSpec[] = [];
  private limitCount: number | null = null;
  private mode: "many" | "single" | "maybeSingle" = "many";

  constructor(
    private readonly firestore: FirestoreServerClient,
    private readonly table: FirestoreTableName,
  ) {}

  select(columns = "*") {
    this.selectCols = columns;
    return this;
  }
  insert(values: Record<string, unknown> | Record<string, unknown>[]) {
    this.op = "insert";
    this.payload = values;
    return this;
  }
  upsert(values: Record<string, unknown>, _options?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = values;
    return this;
  }
  update(values: Record<string, unknown>) {
    this.op = "update";
    this.payload = values;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push({ kind: "eq", column, value });
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push({ kind: "neq", column, value });
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push({ kind: "in", column, values });
    return this;
  }
  ilike(column: string, pattern: string) {
    this.filters.push({ kind: "ilike", column, pattern });
    return this;
  }
  gte(column: string, value: unknown) {
    this.filters.push({ kind: "gte", column, value });
    return this;
  }
  lte(column: string, value: unknown) {
    this.filters.push({ kind: "lte", column, value });
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }
  limit(count: number) {
    this.limitCount = count;
    return this;
  }
  single() {
    this.mode = "single";
    return this.execute();
  }
  maybeSingle() {
    this.mode = "maybeSingle";
    return this.execute();
  }
  then<TResult1 = ServerCompatResult<CompatData>, TResult2 = never>(
    onfulfilled?:
      ((value: ServerCompatResult<CompatData>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private assertFilterOwnership(): void {
    const uid = this.firestore.uid;
    for (const f of this.filters) {
      if (f.kind === "eq" && f.column === "user_id" && String(f.value) !== uid) {
        throw new Error("Forbidden Firestore query: user_id does not match authenticated user.");
      }
      if (
        f.kind === "eq" &&
        this.table === "profiles" &&
        f.column === "id" &&
        String(f.value) !== uid
      ) {
        throw new Error("Forbidden Firestore query: profile id does not match authenticated user.");
      }
    }
  }

  private async loadMatchingRows(): Promise<Record<string, unknown>[]> {
    this.assertFilterOwnership();
    const uid = this.firestore.uid;

    if (this.table === "profiles") {
      const doc = await this.firestore.getDoc(`${P.users}/${uid}`);
      if (!doc) return [];
      return applyRowFilters([normalizeRowForTable(uid, "profiles", doc)], this.filters);
    }

    if (this.table === "workspace_settings") {
      const doc = await this.firestore.getDoc(
        `${P.users}/${uid}/${P.workspace}/${P.workspaceSettingsDocId}`,
      );
      if (!doc) return [];
      return applyRowFilters([normalizeRowForTable(uid, "workspace_settings", doc)], this.filters);
    }

    const colId = collectionIdForTable(this.table);
    const idFilter = this.filters.find((f) => f.kind === "eq" && f.column === "id");
    let rawDocs: DecodedFirestoreDoc[];
    if (idFilter && idFilter.kind === "eq" && typeof idFilter.value === "string") {
      const doc = await this.firestore.getDoc(`${P.users}/${uid}/${colId}/${idFilter.value}`);
      rawDocs = doc ? [doc] : [];
    } else {
      const pushableFilters = this.filters
        .filter((f) => f.column !== "user_id" && f.kind === "eq")
        .map((f) => ({
          field: mapColumnToFirestoreField(this.table, f.column),
          op: "EQUAL" as const,
          value: f.kind === "eq" ? f.value : null,
        }));
      rawDocs = await this.firestore.runQuery({
        collectionId: colId,
        ...(pushableFilters.length > 0 ? { filters: pushableFilters } : {}),
        ...(this.orders.length === 1 && pushableFilters.length === 0
          ? {
              orderBy: [
                {
                  field: mapColumnToFirestoreField(this.table, this.orders[0]!.column),
                  direction: this.orders[0]!.ascending ? "ASCENDING" : "DESCENDING",
                },
              ],
            }
          : {}),
      });
    }

    let rows = applyRowFilters(
      rawDocs.map((d) => normalizeRowForTable(uid, this.table, d)),
      this.filters,
    );

    if (this.orders.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const o of this.orders) {
          const cmp = compareValues(a[o.column], b[o.column]);
          if (cmp !== 0) return o.ascending ? cmp : -cmp;
        }
        return 0;
      });
    }

    if (this.limitCount !== null && this.limitCount >= 0) {
      rows = rows.slice(0, this.limitCount);
    }
    return rows;
  }

  private finalize(rows: Record<string, unknown>[]): ServerCompatResult<CompatData> {
    const projected = rows.map((r) => pickColumns(r, this.selectCols));
    if (this.mode === "single") {
      if (projected.length === 0) {
        return { data: null, error: new Error(`No matching ${this.table} record found.`) };
      }
      return { data: projected[0], error: null };
    }
    if (this.mode === "maybeSingle") {
      return { data: projected[0] ?? null, error: null };
    }
    return { data: projected, error: null };
  }

  private async execute(): Promise<ServerCompatResult<CompatData>> {
    const uid = this.firestore.uid;
    try {
      if (this.op === "select") {
        return this.finalize(await this.loadMatchingRows());
      }

      if (this.op === "upsert") {
        const raw = (this.payload ?? {}) as Record<string, unknown>;
        if (this.table === "workspace_settings") {
          assertRowOwner(uid, raw);
          const settings = settingsSchema.parse(raw["settings"] ?? defaultSettings);
          const versions = Array.isArray(raw["versions"])
            ? raw["versions"].slice(-FIRESTORE_LIMITS.maxWorkspaceVersions)
            : [];
          const path = `${P.users}/${uid}/${P.workspace}/${P.workspaceSettingsDocId}`;
          await this.firestore.setDoc(
            path,
            { uid, settings, versions },
            { serverTimestamps: ["updatedAt"] },
          );
          return this.finalize([
            { user_id: uid, settings, versions, updated_at: new Date().toISOString() },
          ]);
        }

        if (this.table === "profiles") {
          assertRowOwner(uid, raw, "id");
          const path = `${P.users}/${uid}`;
          const existing = await this.firestore.getDoc(path);
          const patch: Record<string, unknown> = { uid };
          if (typeof raw["name"] === "string") {
            patch["name"] = raw["name"].trim().slice(0, 120);
          }
          if (typeof raw["nickname"] === "string") {
            patch["nickname"] = raw["nickname"].trim().slice(0, 80);
          }
          const avatarUrl = raw["avatar_url"] ?? raw["photoURL"];
          if (
            typeof avatarUrl === "string" &&
            (avatarUrl === "" || /^https:\/\//i.test(avatarUrl))
          ) {
            patch["photoURL"] = avatarUrl.slice(0, 2048);
          }
          const serverTimestamps = existing ? ["updatedAt"] : ["createdAt", "updatedAt"];
          await this.firestore.setDoc(path, patch, {
            merge: Boolean(existing),
            serverTimestamps,
          });
          const merged = { ...(existing?.data ?? {}), ...patch };
          return this.finalize([
            {
              id: uid,
              name: asString(merged["name"]),
              nickname: asString(merged["nickname"]),
              email: typeof merged["email"] === "string" ? merged["email"] : null,
              avatar_url: typeof merged["photoURL"] === "string" ? merged["photoURL"] : null,
              updated_at: new Date().toISOString(),
            },
          ]);
        }

        if (this.table === "folders") {
          assertRowOwner(uid, raw);
          const name = asString(raw["name"]).trim().slice(0, FIRESTORE_LIMITS.maxFolderNameChars);
          if (!name) throw new Error("Folder name is required.");
          const id = normalizeFolderId(name);
          const path = `${P.users}/${uid}/${P.folders}/${id}`;
          const existing = await this.firestore.getDoc(path);
          if (existing) {
            return this.finalize([normalizeRowForTable(uid, "folders", existing)]);
          }
          const payload = { uid, name, nameLower: normalizeFolderName(name) };
          await this.firestore.setDoc(path, payload, { serverTimestamps: ["createdAt"] });
          return this.finalize([{ id, user_id: uid, name, created_at: new Date().toISOString() }]);
        }

        throw new Error(`Upsert is not supported for table "${this.table}".`);
      }

      if (this.op === "insert") {
        const list = Array.isArray(this.payload)
          ? (this.payload as Record<string, unknown>[])
          : [(this.payload ?? {}) as Record<string, unknown>];
        if (list.length === 0) return this.finalize([]);
        const prepared = list.map((item) => buildInsertPayload(uid, this.table, item));
        await this.firestore.commitWrites(
          prepared.map((p) => ({
            type: "set" as const,
            path: p.path,
            data: p.data,
            serverTimestamps: p.serverTimestamps,
          })),
        );
        const nowIso = new Date().toISOString();
        const rows = prepared.map((p) =>
          normalizeRowForTable(uid, this.table, {
            id: p.id,
            path: p.path,
            data: {
              ...p.data,
              createdAt: nowIso,
              ...(p.serverTimestamps.includes("updatedAt") ? { updatedAt: nowIso } : {}),
            },
            createTime: nowIso,
            updateTime: nowIso,
          }),
        );
        return this.finalize(rows);
      }

      if (this.op === "update") {
        const patchRaw = (this.payload ?? {}) as Record<string, unknown>;
        const matching = await this.loadMatchingRows();
        if (matching.length === 0) return this.finalize([]);
        const colId = collectionIdForTable(this.table);
        const updatedRows: Record<string, unknown>[] = [];
        const writes = matching.map((row) => {
          const id = String(row["id"]);
          const data: Record<string, unknown> = {};
          const serverTimestamps: string[] = [];
          for (const [key, val] of Object.entries(patchRaw)) {
            if (key === "id" || key === "user_id" || key === "created_at") continue;
            if (this.table === "topics" && key === "updated_at") {
              continue;
            }
            const field = mapColumnToFirestoreField(this.table, key);
            if (this.table === "reminders" && field === "dueAt" && typeof val === "string") {
              const ms = Date.parse(val);
              if (!Number.isFinite(ms)) throw new Error("Invalid reminder due date.");
              data[field] = new Date(ms);
            } else {
              data[field] = val;
            }
          }
          if (this.table === "topics") {
            serverTimestamps.push("updatedAt");
          }
          const merged = { ...row };
          for (const [key, val] of Object.entries(patchRaw)) {
            if (key !== "id" && key !== "user_id" && key !== "created_at") {
              merged[key] = val;
            }
          }
          if (this.table === "topics") {
            merged["updated_at"] = new Date().toISOString();
          }
          updatedRows.push(merged);
          return {
            type: "update" as const,
            path: `${P.users}/${uid}/${colId}/${id}`,
            data,
            updateMask: Object.keys(data),
            ...(serverTimestamps.length > 0 ? { serverTimestamps } : {}),
          };
        });
        await this.firestore.commitWrites(writes);
        return this.finalize(updatedRows);
      }

      if (this.op === "delete") {
        const matching = await this.loadMatchingRows();
        if (matching.length === 0) return this.finalize([]);
        const colId = collectionIdForTable(this.table);
        await this.firestore.commitWrites(
          matching.map((row) => ({
            type: "delete" as const,
            path: `${P.users}/${uid}/${colId}/${String(row["id"])}`,
          })),
        );
        return this.finalize(matching);
      }

      return { data: null, error: new Error(`Unsupported operation: ${this.op}`) };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return { data: null, error };
    }
  }
}

export interface FirestoreCompatClient {
  from: (table: FirestoreTableName) => FirestoreCompatQueryBuilder;
  readonly firestore: FirestoreServerClient;
  readonly uid: string;
}

export function createFirestoreCompatClient(
  firestore: FirestoreServerClient,
): FirestoreCompatClient {
  return {
    firestore,
    uid: firestore.uid,
    from(table: FirestoreTableName) {
      assertTable(table);
      return new FirestoreCompatQueryBuilder(firestore, table);
    },
  };
}

export interface FirestoreServerRepo {
  readonly firestore: FirestoreServerClient;
  readonly uid: string;
  getProfile: () => Promise<{ name: string; nickname: string; email: string | null } | null>;
  getWorkspaceSettingsDoc: () => Promise<{
    settings: WorkspaceSettings;
    versions: WorkspaceSettings[];
  }>;
  saveWorkspaceSettingsDoc: (
    settings: WorkspaceSettings,
    versions: WorkspaceSettings[],
  ) => Promise<void>;
  upsertFolder: (name: string) => Promise<{ id: string; name: string }>;
  createLibraryItem: (input: {
    folderId: string;
    title: string;
    kind: LibraryItemKind;
    content: string;
    url: string;
  }) => Promise<Record<string, unknown>>;
  getLibraryItem: (itemId: string) => Promise<Record<string, unknown> | null>;
  listLibraryItems: (maxItems?: number) => Promise<Record<string, unknown>[]>;
  listMemories: (maxItems?: number) => Promise<Record<string, unknown>[]>;
  listTopics: (maxItems?: number) => Promise<Record<string, unknown>[]>;
  listReminders: (options?: {
    done?: boolean;
    maxItems?: number;
  }) => Promise<Record<string, unknown>[]>;
  listPlannerTasks: (options?: {
    day?: string;
    done?: boolean;
    orderBy?: "created_at" | "day";
    ascending?: boolean;
    maxItems?: number;
  }) => Promise<Record<string, unknown>[]>;
  createPlannerTasksBatch: (
    tasks: Array<{ title: string; day: string; done?: boolean }>,
  ) => Promise<Array<{ id: string; title: string; day: string; done: boolean }>>;
  createReminder: (input: {
    title: string;
    dueAtIso: string;
    recurrence?: ReminderRecurrence;
  }) => Promise<Record<string, unknown>>;
  listMessages: (options?: {
    sinceIso?: string;
    maxItems?: number;
  }) => Promise<Record<string, unknown>[]>;
  listFlashcards: (maxItems?: number) => Promise<Record<string, unknown>[]>;
  createFlashcardsBatch: (
    cards: Array<{ subject: string; question: string; answer: string }>,
  ) => Promise<void>;
}

export function createFirestoreServerRepo(firestore: FirestoreServerClient): FirestoreServerRepo {
  const compat = createFirestoreCompatClient(firestore);
  const uid = firestore.uid;

  return {
    firestore,
    uid,
    async getProfile() {
      const res = await compat
        .from("profiles")
        .select("name,nickname,email")
        .eq("id", uid)
        .maybeSingle();
      if (res.error) throw res.error;
      if (!res.data) return null;
      return {
        name: asString(res.data["name"]),
        nickname: asString(res.data["nickname"]),
        email: typeof res.data["email"] === "string" ? res.data["email"] : null,
      };
    },
    async getWorkspaceSettingsDoc() {
      const res = await compat
        .from("workspace_settings")
        .select("*")
        .eq("user_id", uid)
        .maybeSingle();
      if (res.error) throw res.error;
      const settings = settingsSchema.parse(res.data?.["settings"] ?? defaultSettings);
      const rawVersions = Array.isArray(res.data?.["versions"]) ? res.data["versions"] : [];
      const versions: WorkspaceSettings[] = [];
      for (const entry of rawVersions.slice(-FIRESTORE_LIMITS.maxWorkspaceVersions)) {
        const parsed = settingsSchema.safeParse(entry);
        if (parsed.success) versions.push(parsed.data);
      }
      return { settings, versions };
    },
    async saveWorkspaceSettingsDoc(settings, versions) {
      const res = await compat
        .from("workspace_settings")
        .upsert({ user_id: uid, settings, versions });
      if (res.error) throw res.error;
    },
    async upsertFolder(name) {
      const res = await compat
        .from("folders")
        .upsert({ user_id: uid, name })
        .select("id,name")
        .single();
      if (res.error || !res.data) throw res.error ?? new Error("Could not create folder.");
      return { id: asString(res.data["id"]), name: asString(res.data["name"]) };
    },
    async createLibraryItem(input) {
      const res = await compat
        .from("library_items")
        .insert({
          user_id: uid,
          folder_id: input.folderId,
          title: input.title,
          kind: input.kind,
          content: input.content,
          url: input.url,
        })
        .select("*")
        .single();
      if (res.error || !res.data) throw res.error ?? new Error("Could not save library item.");
      return res.data;
    },
    async getLibraryItem(itemId) {
      const res = await compat
        .from("library_items")
        .select("*")
        .eq("id", itemId)
        .eq("user_id", uid)
        .maybeSingle();
      if (res.error) throw res.error;
      return res.data ?? null;
    },
    async listLibraryItems(maxItems = 12) {
      const res = await compat
        .from("library_items")
        .select("id,title,kind,content,url,folder_id")
        .eq("user_id", uid)
        .order("created_at", { ascending: false })
        .limit(maxItems);
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async listMemories(maxItems = 50) {
      const res = await compat
        .from("memories")
        .select("id,content,created_at")
        .eq("user_id", uid)
        .order("created_at", { ascending: false })
        .limit(maxItems);
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async listTopics(maxItems = 8) {
      const res = await compat
        .from("topics")
        .select("id,title,updated_at")
        .eq("user_id", uid)
        .order("updated_at", { ascending: false })
        .limit(maxItems);
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async listReminders(options = {}) {
      let q = compat.from("reminders").select("id,title,due_at,done,recurrence").eq("user_id", uid);
      if (typeof options.done === "boolean") q = q.eq("done", options.done);
      q = q.order("due_at", { ascending: true }).limit(options.maxItems ?? 25);
      const res = await q;
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async listPlannerTasks(options = {}) {
      let q = compat
        .from("planner_tasks")
        .select("id,title,day,done,created_at")
        .eq("user_id", uid);
      if (options.day) q = q.eq("day", options.day);
      if (typeof options.done === "boolean") q = q.eq("done", options.done);
      q = q
        .order(options.orderBy ?? "created_at", { ascending: options.ascending ?? false })
        .limit(options.maxItems ?? 40);
      const res = await q;
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async createPlannerTasksBatch(tasks) {
      const res = await compat
        .from("planner_tasks")
        .insert(
          tasks.map((t) => ({ title: t.title, day: t.day, done: t.done ?? false, user_id: uid })),
        )
        .select("id,title,day,done");
      if (res.error) throw res.error;
      return (res.data ?? []).map((t) => ({
        id: asString(t["id"]),
        title: asString(t["title"]),
        day: asString(t["day"]),
        done: asBool(t["done"], false),
      }));
    },
    async createReminder(input) {
      const res = await compat
        .from("reminders")
        .insert({
          user_id: uid,
          title: input.title,
          due_at: input.dueAtIso,
          recurrence: input.recurrence ?? "once",
        })
        .select("id,title,due_at,recurrence")
        .single();
      if (res.error || !res.data) throw res.error ?? new Error("Could not create reminder.");
      return res.data;
    },
    async listMessages(options = {}) {
      let q = compat.from("messages").select("id,role,content,created_at").eq("user_id", uid);
      if (options.sinceIso) q = q.gte("created_at", options.sinceIso);
      q = q.order("created_at", { ascending: false }).limit(options.maxItems ?? 35);
      const res = await q;
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async listFlashcards(maxItems = 60) {
      const res = await compat
        .from("flashcards")
        .select("id,subject,question,answer")
        .eq("user_id", uid)
        .limit(maxItems);
      if (res.error) throw res.error;
      return res.data ?? [];
    },
    async createFlashcardsBatch(cards) {
      const res = await compat
        .from("flashcards")
        .insert(cards.map((c) => ({ ...c, user_id: uid })));
      if (res.error) throw res.error;
    },
  };
}
