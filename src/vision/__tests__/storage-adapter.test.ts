import { beforeEach, describe, expect, it } from "vitest";
import { ElectronFaceStorageAdapter } from "../adapters/ElectronFaceStorageAdapter";
import { WebFaceStorageAdapter } from "../adapters/WebFaceStorageAdapter";
import { createBiometricConsent } from "../privacy/biometricConsent";

function unitVec(axis: number): Float32Array {
  const v = new Float32Array(128);
  v[axis] = 1;
  return v;
}

describe("WebFaceStorageAdapter & ElectronFaceStorageAdapter", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("enforces per-user isolation, zero localStorage writes, and fails closed when unauthenticated", async () => {
    let activeUser: string | null = "user-a";
    const adapter = new WebFaceStorageAdapter({
      resolveAuthenticatedUserId: async () => activeUser,
    });

    const status = adapter.getStorageStatus();
    expect(status.storageMode).toBe("memory-only-fail-closed");
    expect(status.persistentEncryptionActive).toBe(false);

    // Enroll Rihan for user-a
    const rihan = await adapter.enrollPerson({
      userId: "user-a",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      consent: createBiometricConsent("owner_enrollment", "Rihan"),
      embeddings: [
        {
          vector: unitVec(0),
          modelId: "opencv-sface-2021dec",
          modelVersion: "1.0.0",
          angle: "straight",
          qualityScore: 100,
        },
      ],
    });
    expect(rihan.isOwner).toBe(true);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // Cross-user access denied
    await expect(adapter.getEnrolledPeople("user-b")).rejects.toThrow(/Unauthorized/i);

    // Switch session to user-b -> user-a's data is completely isolated
    activeUser = "user-b";
    await adapter.enrollPerson({
      userId: "user-b",
      name: "OtherUser",
      relationship: "Owner",
      isOwner: true,
      consent: createBiometricConsent("owner_enrollment", "OtherUser"),
      embeddings: [
        {
          vector: unitVec(5),
          modelId: "opencv-sface-2021dec",
          modelVersion: "1.0.0",
          angle: "straight",
          qualityScore: 95,
        },
      ],
    });
    expect(await adapter.getEnrolledPeople("user-b")).toHaveLength(1);

    // Purge user-b only -> user-a remains intact
    await adapter.purgeFaceData("user-b");
    expect(await adapter.getEnrolledPeople("user-b")).toHaveLength(0);

    activeUser = "user-a";
    expect(await adapter.getEnrolledPeople("user-a")).toHaveLength(1);

    // Unauthenticated session fails closed
    activeUser = null;
    await expect(adapter.getEnrolledPeople("user-a")).rejects.toThrow(/Unauthorized/i);
  });

  it("ElectronFaceStorageAdapter fails closed honestly without a connected main-process bridge", async () => {
    const adapter = new ElectronFaceStorageAdapter(null);
    const status = adapter.getStorageStatus();
    expect(status.storageMode).toBe("unavailable");
    expect(status.persistentEncryptionActive).toBe(false);
    await expect(adapter.getEnrolledPeople("user-a")).rejects.toThrow(/not connected/i);
    await expect(adapter.purgeFaceData("user-a")).rejects.toThrow(/not connected/i);
  });

  it("persists profiles encrypted across refreshes via IndexedDB + non-extractable AES-GCM key and wipes on purge", async () => {
    // Lightweight in-memory IndexedDB stub for Node/jsdom
    const stores = new Map<string, Map<string, unknown>>();
    const makeStore = (name: string) => {
      let map = stores.get(name);
      if (!map) {
        map = new Map();
        stores.set(name, map);
      }
      return map;
    };
    const fakeDb = {
      objectStoreNames: { contains: (n: string) => stores.has(n) },
      createObjectStore: (n: string) => makeStore(n),
      transaction: (storeName: string) => {
        const tx: {
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          objectStore: () => {
            get: (k: string) => {
              result: unknown;
              onsuccess: (() => void) | null;
              onerror: (() => void) | null;
            };
            put: (v: unknown, k: string) => void;
            delete: (k: string) => void;
          };
        } = {
          oncomplete: null,
          onerror: null,
          objectStore: () => {
            const map = makeStore(storeName);
            return {
              get: (k: string) => {
                const req: {
                  result: unknown;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  result: undefined,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  req.result = map.get(k);
                  req.onsuccess?.();
                });
                return req;
              },
              put: (v: unknown, k: string) => {
                map.set(k, v);
                queueMicrotask(() => tx.oncomplete?.());
              },
              delete: (k: string) => {
                map.delete(k);
                queueMicrotask(() => tx.oncomplete?.());
              },
            };
          },
        };
        return tx;
      },
    };
    const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      value: {
        open: () => {
          const req: {
            result: typeof fakeDb;
            onupgradeneeded: (() => void) | null;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: fakeDb,
            onupgradeneeded: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => {
            req.onupgradeneeded?.();
            req.onsuccess?.();
          });
          return req;
        },
      },
    });

    try {
      const adapterBeforeRefresh = new WebFaceStorageAdapter({
        resolveAuthenticatedUserId: async () => "user-refresh",
        dbName: "test-vault",
      });
      expect(adapterBeforeRefresh.getStorageStatus().storageMode).toBe("encrypted-indexeddb");
      expect(adapterBeforeRefresh.getStorageStatus().persistentEncryptionActive).toBe(true);

      await adapterBeforeRefresh.enrollPerson({
        userId: "user-refresh",
        name: "Rihan",
        relationship: "Owner",
        isOwner: true,
        consent: createBiometricConsent("owner_enrollment", "Rihan"),
        embeddings: [
          {
            vector: unitVec(0),
            modelId: "opencv-sface-2021dec",
            modelVersion: "2.0.0-sface-5pt",
            angle: "straight",
            qualityScore: 95,
          },
        ],
      });

      // Verify zero localStorage/sessionStorage writes and zero plaintext inside IndexedDB vault
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
      const vaultEntries = [...(stores.get("vault")?.values() ?? [])] as Array<{
        ciphertext: ArrayBuffer;
      }>;
      expect(vaultEntries).toHaveLength(1);
      const cipherTextPreview = new TextDecoder("utf-8", { fatal: false }).decode(
        new Uint8Array(vaultEntries[0]!.ciphertext),
      );
      expect(cipherTextPreview).not.toContain("Rihan");

      // Simulate full page refresh with a brand-new adapter instance calling scene + people CONCURRENTLY
      // (exact race condition that previously returned [] on refresh!)
      const adapterAfterRefresh = new WebFaceStorageAdapter({
        resolveAuthenticatedUserId: async () => "user-refresh",
        dbName: "test-vault",
      });
      const [_prevScene, restored] = await Promise.all([
        adapterAfterRefresh.getPreviousSceneSnapshot("user-refresh"),
        adapterAfterRefresh.getEnrolledPeople("user-refresh"),
      ]);
      expect(_prevScene).toBeNull();
      expect(restored).toHaveLength(1);
      expect(restored[0]!.name).toBe("Rihan");
      expect(restored[0]!.isOwner).toBe(true);
      expect(restored[0]!.embeddings[0]!.vector).toBeInstanceOf(Float32Array);

      // Purge wipes encrypted vault and key completely
      await adapterAfterRefresh.purgeFaceData("user-refresh");
      expect(stores.get("vault")?.size ?? 0).toBe(0);
      expect(stores.get("keys")?.size ?? 0).toBe(0);

      const adapterAfterPurge = new WebFaceStorageAdapter({
        resolveAuthenticatedUserId: async () => "user-refresh",
        dbName: "test-vault",
      });
      expect(await adapterAfterPurge.getEnrolledPeople("user-refresh")).toHaveLength(0);
    } finally {
      Object.defineProperty(globalThis, "indexedDB", {
        configurable: true,
        value: prevIdb,
      });
    }
  });

  it("replaces an adaptive embedding in place via replaceEmbeddingId without growing gallery length", async () => {
    const adapter = new WebFaceStorageAdapter({
      resolveAuthenticatedUserId: async () => "user-adapt",
    });

    const person = await adapter.enrollPerson({
      userId: "user-adapt",
      name: "Rihan",
      relationship: "Owner",
      isOwner: true,
      consent: createBiometricConsent("owner_enrollment", "Rihan"),
      embeddings: [
        {
          vector: unitVec(0),
          modelId: "opencv-sface-2021dec",
          modelVersion: "2.0.0-sface-5pt",
          angle: "straight",
          qualityScore: 95,
        },
        {
          vector: unitVec(1),
          modelId: "opencv-sface-2021dec",
          modelVersion: "2.0.0-sface-5pt",
          angle: "lighting",
          qualityScore: 80,
        },
      ],
    });

    const replaceTargetId = person.embeddings[1]!.id;
    const replaced = await adapter.saveEmbedding({
      userId: "user-adapt",
      personId: person.personId,
      replaceEmbeddingId: replaceTargetId,
      vector: unitVec(2),
      modelId: "opencv-sface-2021dec",
      modelVersion: "2.0.0-sface-5pt",
      angle: "lighting",
      qualityScore: 88,
    });

    const people = await adapter.getEnrolledPeople("user-adapt");
    expect(people[0]!.embeddings).toHaveLength(2);
    expect(people[0]!.embeddingCount).toBe(2);
    expect(people[0]!.embeddings[0]!.id).toBe(person.embeddings[0]!.id);
    expect(people[0]!.embeddings[0]!.vector[0]).toBe(1);
    expect(people[0]!.embeddings[1]!.id).toBe(replaced.id);
    expect(people[0]!.embeddings[1]!.id).not.toBe(replaceTargetId);
    expect(people[0]!.embeddings[1]!.vector[2]).toBe(1);
    expect(people[0]!.embeddings[1]!.qualityScore).toBe(88);
  });

  it("rolls back in-memory writes on IndexedDB persistence failure and retries hydration after transient read failure", async () => {
    const stores = new Map<string, Map<string, unknown>>();
    let failWrites = false;
    let failReads = true;

    const makeStore = (name: string) => {
      let map = stores.get(name);
      if (!map) {
        map = new Map();
        stores.set(name, map);
      }
      return map;
    };

    const fakeDb = {
      objectStoreNames: { contains: (n: string) => stores.has(n) },
      createObjectStore: (n: string) => makeStore(n),
      transaction: (storeName: string) => {
        const tx: {
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          error?: Error | null;
          objectStore: () => {
            get: (k: string) => {
              result: unknown;
              error?: Error | null;
              onsuccess: (() => void) | null;
              onerror: (() => void) | null;
            };
            put: (v: unknown, k: string) => void;
            delete: (k: string) => void;
          };
        } = {
          oncomplete: null,
          onerror: null,
          error: null,
          objectStore: () => {
            const map = makeStore(storeName);
            return {
              get: (k: string) => {
                const req: {
                  result: unknown;
                  error?: Error | null;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  if (failReads && storeName === "vault") {
                    req.error = new Error("Transient IDB read failure");
                    req.onerror?.();
                    return;
                  }
                  req.result = map.get(k);
                  req.onsuccess?.();
                });
                return req;
              },
              put: (v: unknown, k: string) => {
                queueMicrotask(() => {
                  if (failWrites && storeName === "vault") {
                    tx.error = new Error("QuotaExceededError");
                    tx.onerror?.();
                    return;
                  }
                  map.set(k, v);
                  tx.oncomplete?.();
                });
              },
              delete: (k: string) => {
                map.delete(k);
                queueMicrotask(() => tx.oncomplete?.());
              },
            };
          },
        };
        return tx;
      },
    };

    const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      value: {
        open: () => {
          const req: {
            result: typeof fakeDb;
            onupgradeneeded: (() => void) | null;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: fakeDb,
            onupgradeneeded: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => {
            req.onupgradeneeded?.();
            req.onsuccess?.();
          });
          return req;
        },
      },
    });

    try {
      const adapter = new WebFaceStorageAdapter({
        resolveAuthenticatedUserId: async () => "user-err",
        dbName: "test-vault-err",
      });

      // 1st read fails transiently -> MUST reject and NOT cache the failed hydration
      await expect(adapter.getEnrolledPeople("user-err")).rejects.toThrow(/Transient IDB read/i);
      expect(adapter.getStorageStatus().storageMode).toBe("unavailable");
      expect(adapter.getStorageStatus().persistentEncryptionActive).toBe(false);
      expect(adapter.getStorageStatus().summary).toMatch(/Transient IDB read/i);

      // 2nd read succeeds once IDB recovers
      failReads = false;
      expect(await adapter.getEnrolledPeople("user-err")).toEqual([]);
      expect(adapter.getStorageStatus().storageMode).toBe("encrypted-indexeddb");
      expect(adapter.getStorageStatus().persistentEncryptionActive).toBe(true);

      // Now simulate write failure -> enrollPerson MUST reject, roll back in-memory list, and report error
      failWrites = true;
      await expect(
        adapter.enrollPerson({
          userId: "user-err",
          name: "Rihan",
          relationship: "Owner",
          isOwner: true,
          consent: createBiometricConsent("owner_enrollment", "Rihan"),
          embeddings: [
            {
              vector: unitVec(0),
              modelId: "opencv-sface-2021dec",
              modelVersion: "2.0.0-sface-5pt",
              angle: "straight",
              qualityScore: 92,
            },
          ],
        }),
      ).rejects.toThrow(/QuotaExceededError|persist/i);
      expect(adapter.getStorageStatus().storageMode).toBe("unavailable");
      expect(adapter.getStorageStatus().summary).toMatch(/QuotaExceededError|save/i);

      // Rolled back so memory does not lie about unsaved profiles
      expect(await adapter.getEnrolledPeople("user-err")).toHaveLength(0);
    } finally {
      Object.defineProperty(globalThis, "indexedDB", {
        configurable: true,
        value: prevIdb,
      });
    }
  });
});
