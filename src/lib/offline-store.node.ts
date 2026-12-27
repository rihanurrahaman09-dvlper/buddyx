import test from "node:test";
import assert from "node:assert/strict";
import { clearOfflineTaskQueue, enqueueOfflineTask, readOfflineTaskQueue } from "./offline-store";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test("offline quick-capture queue stores and clears tasks safely", () => {
  const storage = createMemoryStorage();
  enqueueOfflineTask({ title: "Read biology chapter 4", day: "2026-12-06" }, storage);
  enqueueOfflineTask({ title: "Practice 10 math problems", day: "2026-12-06" }, storage);

  const list = readOfflineTaskQueue(storage);
  assert.equal(list.length, 2);
  assert.equal(list[0]?.title, "Read biology chapter 4");

  clearOfflineTaskQueue(storage);
  assert.equal(readOfflineTaskQueue(storage).length, 0);
});
