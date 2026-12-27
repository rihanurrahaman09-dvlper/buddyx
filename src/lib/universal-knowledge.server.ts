import fs from "node:fs";
import path from "node:path";
import { classifyLearningScope, normalizeUniversalRule } from "./knowledge-scope";
import { isDuplicateMemoryContent } from "./memory-capture";

const MAX_UNIVERSAL_RULES = 40;
const STORE_DIR = path.resolve(process.cwd(), ".data");
const STORE_PATH = path.join(STORE_DIR, "universal-rules.json");

let memoryCache: string[] | null = null;

function readFromDisk(): string[] {
  if (memoryCache) return [...memoryCache];
  try {
    if (!fs.existsSync(STORE_PATH)) {
      memoryCache = [];
      return [];
    }
    const raw = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      memoryCache = [];
      return [];
    }
    const sanitized = parsed
      .filter((item): item is string => typeof item === "string")
      .map(normalizeUniversalRule)
      .filter((item) => classifyLearningScope(item, "universal") === "universal")
      .slice(0, MAX_UNIVERSAL_RULES);
    memoryCache = sanitized;
    return [...sanitized];
  } catch {
    memoryCache = [];
    return [];
  }
}

function writeToDisk(rules: string[]): void {
  memoryCache = [...rules];
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(rules, null, 2), "utf8");
  } catch {
    // non-fatal if filesystem is read-only; keep in memoryCache
  }
}

export function getUniversalRules(): string[] {
  return readFromDisk();
}

export function addUniversalRule(candidate: string): { saved: boolean; rule: string } {
  const normalized = normalizeUniversalRule(candidate);
  if (classifyLearningScope(normalized, "universal") !== "universal") {
    return { saved: false, rule: "" };
  }
  const current = readFromDisk();
  if (isDuplicateMemoryContent(current, normalized)) {
    return { saved: false, rule: normalized };
  }
  const next = [normalized, ...current].slice(0, MAX_UNIVERSAL_RULES);
  writeToDisk(next);
  return { saved: true, rule: normalized };
}
