import firebaseAppletConfig from "../../firebase-applet-config.json";
import { assertWithinDocumentBudget, chunkArray, FIRESTORE_LIMITS } from "./firestore-types";

/**
 * Server-side Cloud Firestore v1 REST API client.
 *
 * Security model:
 * - Zero service-account private keys or Admin credentials required.
 * - Forwards the caller's cryptographically verified Firebase ID token as
 *   `Authorization: Bearer <idToken>` so Cloud Firestore Security Rules enforce
 *   identical owner-only isolation on server calls as on browser calls.
 * - Works on Spark (free) billing and inside Vite/Nitro SSR without extra packages.
 */

export type FirestorePrimitive = string | number | boolean | null | Date;
export type FirestoreRestValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
  createTime?: string;
  updateTime?: string;
}

export interface DecodedFirestoreDoc<T = Record<string, unknown>> {
  id: string;
  path: string;
  data: T;
  createTime?: string;
  updateTime?: string;
}

export interface StructuredQueryFilter {
  field: string;
  op:
    | "EQUAL"
    | "NOT_EQUAL"
    | "LESS_THAN"
    | "LESS_THAN_OR_EQUAL"
    | "GREATER_THAN"
    | "GREATER_THAN_OR_EQUAL"
    | "IN";
  value: unknown;
}

export interface StructuredQueryOrder {
  field: string;
  direction?: "ASCENDING" | "DESCENDING";
}

export interface FirestoreWriteOp {
  type: "set" | "update" | "delete";
  path: string; // relative to documents root, e.g. "users/{uid}/messages/{id}"
  data?: Record<string, unknown>;
  updateMask?: string[];
  serverTimestamps?: string[];
}

export function resolveFirestoreProjectId(): string {
  const fromApplet = firebaseAppletConfig.projectId?.trim();
  const fromProcess =
    typeof process !== "undefined" && process.env
      ? process.env["FIREBASE_PROJECT_ID"] || process.env["VITE_FIREBASE_PROJECT_ID"]
      : undefined;
  const fromVite =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined)
      : undefined;
  const projectId = (fromApplet || fromProcess || fromVite || "").trim();
  if (!projectId) {
    throw new Error(
      "Missing FIREBASE_PROJECT_ID / VITE_FIREBASE_PROJECT_ID for server Firestore client.",
    );
  }
  return projectId;
}

export function resolveFirestoreDatabaseId(): string {
  const fromApplet = firebaseAppletConfig.firestoreDatabaseId?.trim();
  if (fromApplet) return fromApplet;
  const fromProcess =
    typeof process !== "undefined" && process.env
      ? process.env["FIREBASE_DATABASE_ID"] || process.env["VITE_FIREBASE_DATABASE_ID"]
      : undefined;
  return (fromProcess || "(default)").trim();
}

export function encodeFirestoreValue(value: unknown): FirestoreRestValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === "boolean") {
    return { booleanValue: value };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { nullValue: null };
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => encodeFirestoreValue(item)),
      },
    };
  }
  if (typeof value === "object") {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function encodeFirestoreFields(
  data: Record<string, unknown>,
): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    fields[key] = encodeFirestoreValue(value);
  }
  return fields;
}

export function decodeFirestoreValue(value: FirestoreRestValue): unknown {
  if ("nullValue" in value) return null;
  if ("booleanValue" in value) return value.booleanValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("stringValue" in value) return value.stringValue;
  if ("arrayValue" in value) {
    return (value.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if ("mapValue" in value) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value.mapValue.fields ?? {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function decodeFirestoreDoc<T = Record<string, unknown>>(
  doc: FirestoreRestDocument,
): DecodedFirestoreDoc<T> {
  const fullName = doc.name ?? "";
  const marker = "/documents/";
  const idx = fullName.indexOf(marker);
  const relPath = idx >= 0 ? fullName.slice(idx + marker.length) : fullName;
  const segments = relPath.split("/").filter(Boolean);
  const id = segments.at(-1) ?? "";
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    data[k] = decodeFirestoreValue(v);
  }
  return {
    id,
    path: relPath,
    data: data as T,
    ...(doc.createTime ? { createTime: doc.createTime } : {}),
    ...(doc.updateTime ? { updateTime: doc.updateTime } : {}),
  };
}

function encodeDocumentPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function assertOwnedPath(uid: string, path: string): void {
  const normalized = path.replace(/^\/+/, "");
  const expectedPrefix = `users/${uid}`;
  if (normalized !== expectedPrefix && !normalized.startsWith(`${expectedPrefix}/`)) {
    throw new Error(
      `Forbidden Firestore server path "${normalized}": must be scoped under "${expectedPrefix}".`,
    );
  }
}

export class FirestoreServerError extends Error {
  readonly status: number;
  readonly code?: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "FirestoreServerError";
    this.status = status;
    this.code = code;
  }
}

export interface FirestoreServerClientOptions {
  uid: string;
  idToken: string;
  projectId?: string;
  databaseId?: string;
  fetchImpl?: typeof fetch;
}

export class FirestoreServerClient {
  readonly uid: string;
  readonly projectId: string;
  readonly databaseId: string;
  private readonly idToken: string;
  private readonly fetchImpl: typeof fetch;
  private readonly docsRootName: string;
  private readonly baseUrl: string;

  constructor(options: FirestoreServerClientOptions) {
    if (!options.uid || !options.uid.trim()) {
      throw new Error("FirestoreServerClient requires a verified Firebase UID.");
    }
    if (!options.idToken || !options.idToken.trim()) {
      throw new Error("FirestoreServerClient requires a verified Firebase ID token.");
    }
    this.uid = options.uid.trim();
    this.idToken = options.idToken.trim();
    this.projectId = (options.projectId || resolveFirestoreProjectId()).trim();
    this.databaseId = (options.databaseId || resolveFirestoreDatabaseId()).trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.docsRootName = `projects/${this.projectId}/databases/${this.databaseId}/documents`;
    this.baseUrl = `https://firestore.googleapis.com/v1/${this.docsRootName}`;
  }

  userPath(...segments: string[]): string {
    return ["users", this.uid, ...segments].join("/");
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.idToken}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json; charset=utf-8");
    }
    const res = await this.fetchImpl(url, { ...init, headers });
    return res;
  }

  private async parseError(res: Response): Promise<FirestoreServerError> {
    let message = `Firestore request failed with HTTP ${res.status}`;
    let code: string | undefined;
    try {
      const json = (await res.json()) as {
        error?: { message?: string; status?: string };
      };
      if (json.error?.message) message = json.error.message;
      if (json.error?.status) code = json.error.status;
    } catch {
      // ignore non-JSON body
    }
    return new FirestoreServerError(message, res.status, code);
  }

  async getDoc<T = Record<string, unknown>>(path: string): Promise<DecodedFirestoreDoc<T> | null> {
    assertOwnedPath(this.uid, path);
    const res = await this.request(`${this.baseUrl}/${encodeDocumentPath(path)}`, {
      method: "GET",
    });
    if (res.status === 404) return null;
    if (!res.ok) throw await this.parseError(res);
    const json = (await res.json()) as FirestoreRestDocument;
    return decodeFirestoreDoc<T>(json);
  }

  async setDoc(
    path: string,
    data: Record<string, unknown>,
    options: { merge?: boolean; serverTimestamps?: string[] } = {},
  ): Promise<DecodedFirestoreDoc> {
    assertOwnedPath(this.uid, path);
    assertWithinDocumentBudget(data, FIRESTORE_LIMITS.maxDocumentBytes, `Document ${path}`);

    if (options.serverTimestamps && options.serverTimestamps.length > 0) {
      await this.commitWrites([
        {
          type: options.merge ? "update" : "set",
          path,
          data,
          ...(options.merge ? { updateMask: Object.keys(data) } : {}),
          serverTimestamps: options.serverTimestamps,
        },
      ]);
      const nowIso = new Date().toISOString();
      const merged: Record<string, unknown> = { ...data };
      for (const field of options.serverTimestamps) merged[field] = nowIso;
      const segments = path.split("/").filter(Boolean);
      return {
        id: segments.at(-1) ?? "",
        path,
        data: merged,
        updateTime: nowIso,
      };
    }

    const fields = encodeFirestoreFields(data);
    let url = `${this.baseUrl}/${encodeDocumentPath(path)}`;
    if (options.merge) {
      const keys = Object.keys(fields);
      if (keys.length > 0) {
        const params = new URLSearchParams();
        for (const key of keys) params.append("updateMask.fieldPaths", key);
        url += `?${params.toString()}`;
      }
    }
    const res = await this.request(url, {
      method: "PATCH",
      body: JSON.stringify({ fields }),
    });
    if (!res.ok) throw await this.parseError(res);
    const json = (await res.json()) as FirestoreRestDocument;
    return decodeFirestoreDoc(json);
  }

  async deleteDoc(path: string): Promise<void> {
    assertOwnedPath(this.uid, path);
    const res = await this.request(`${this.baseUrl}/${encodeDocumentPath(path)}`, {
      method: "DELETE",
    });
    if (res.status === 404) return;
    if (!res.ok) throw await this.parseError(res);
  }

  async runQuery<T = Record<string, unknown>>(options: {
    parentPath?: string; // defaults to `users/${this.uid}`
    collectionId: string;
    filters?: StructuredQueryFilter[];
    orderBy?: StructuredQueryOrder[];
    limit?: number;
  }): Promise<DecodedFirestoreDoc<T>[]> {
    const parentPath = options.parentPath ?? this.userPath();
    assertOwnedPath(this.uid, parentPath);

    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId: options.collectionId }],
    };

    if (options.filters && options.filters.length > 0) {
      const fieldFilters = options.filters.map((f) => ({
        fieldFilter: {
          field: { fieldPath: f.field },
          op: f.op,
          value: encodeFirestoreValue(f.value),
        },
      }));
      structuredQuery["where"] =
        fieldFilters.length === 1
          ? fieldFilters[0]
          : {
              compositeFilter: {
                op: "AND",
                filters: fieldFilters,
              },
            };
    }

    if (options.orderBy && options.orderBy.length > 0) {
      structuredQuery["orderBy"] = options.orderBy.map((o) => ({
        field: { fieldPath: o.field },
        direction: o.direction ?? "ASCENDING",
      }));
    }

    if (typeof options.limit === "number" && options.limit > 0) {
      structuredQuery["limit"] = Math.floor(options.limit);
    }

    const url = `${this.baseUrl}/${encodeDocumentPath(parentPath)}:runQuery`;
    const res = await this.request(url, {
      method: "POST",
      body: JSON.stringify({ structuredQuery }),
    });
    if (!res.ok) throw await this.parseError(res);

    const rows = (await res.json()) as Array<{ document?: FirestoreRestDocument }>;
    return rows
      .filter((row): row is { document: FirestoreRestDocument } => Boolean(row.document))
      .map((row) => decodeFirestoreDoc<T>(row.document));
  }

  async commitWrites(ops: readonly FirestoreWriteOp[]): Promise<void> {
    if (ops.length === 0) return;
    for (const op of ops) {
      assertOwnedPath(this.uid, op.path);
      if (op.type === "set" && op.data) {
        assertWithinDocumentBudget(
          op.data,
          FIRESTORE_LIMITS.maxDocumentBytes,
          `Batch document ${op.path}`,
        );
      }
    }

    const url = `${this.baseUrl}:commit`;
    for (const chunk of chunkArray(ops, FIRESTORE_LIMITS.maxWriteBatchOps)) {
      const writes = chunk.map((op) => {
        const docName = `${this.docsRootName}/${op.path.replace(/^\/+/, "")}`;
        if (op.type === "delete") {
          return { delete: docName };
        }
        const serverFields = (op.serverTimestamps ?? []).filter(Boolean);
        const rawData = { ...(op.data ?? {}) };
        for (const sf of serverFields) delete rawData[sf];
        const fields = encodeFirestoreFields(rawData);
        const writeObj: Record<string, unknown> = {
          update: {
            name: docName,
            fields,
          },
        };
        if (op.type === "update") {
          const maskPaths = Array.from(new Set([...(op.updateMask ?? Object.keys(rawData))]));
          writeObj["updateMask"] = { fieldPaths: maskPaths };
        }
        if (serverFields.length > 0) {
          writeObj["updateTransforms"] = serverFields.map((fieldPath) => ({
            fieldPath,
            setToServerValue: "REQUEST_TIME",
          }));
        }
        return writeObj;
      });
      const res = await this.request(url, {
        method: "POST",
        body: JSON.stringify({ writes }),
      });
      if (!res.ok) throw await this.parseError(res);
    }
  }
}

export function createFirestoreServerClient(
  options: FirestoreServerClientOptions,
): FirestoreServerClient {
  return new FirestoreServerClient(options);
}
