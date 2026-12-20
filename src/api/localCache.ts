/**
 * Lightweight IndexedDB local cache for EDCA Mobile.
 * Scoped per desktop peer/server so switching desktops never mixes data,
 * and supports instant revocation cleanup when desktop denies access (403).
 */

import type { GroupDetail, GroupSummary, MemoryItem } from "./mobileClient";

const DB_NAME = "edca_mobile_cache_v1";
const STORE_NAME = "kv";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeletePrefix(prefix: string): Promise<void> {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === "string" && cursor.key.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface CachedPayload<T> {
  data: T;
  syncedAt: number;
}

export async function loadCachedSpaces(
  scopeKey: string
): Promise<Array<{ space_id: string; name: string }> | null> {
  if (!scopeKey) return null;
  const hit = await idbGet<CachedPayload<Array<{ space_id: string; name: string }>>>(
    `mem:${scopeKey}:spaces`
  );
  return Array.isArray(hit?.data) ? hit.data : null;
}

export async function saveCachedSpaces(
  scopeKey: string,
  spaces: Array<{ space_id: string; name: string }>
): Promise<void> {
  if (!scopeKey) return;
  await idbSet(`mem:${scopeKey}:spaces`, { data: spaces, syncedAt: Date.now() });
}

export async function loadCachedMemories(scopeKey: string): Promise<MemoryItem[] | null> {
  if (!scopeKey) return null;
  const hit = await idbGet<CachedPayload<MemoryItem[]>>(`mem:${scopeKey}:items`);
  return Array.isArray(hit?.data) ? hit.data : null;
}

export async function saveCachedMemories(scopeKey: string, items: MemoryItem[]): Promise<void> {
  if (!scopeKey) return;
  await idbSet(`mem:${scopeKey}:items`, { data: items, syncedAt: Date.now() });
}

export async function loadCachedGroups(scopeKey: string): Promise<GroupSummary[] | null> {
  if (!scopeKey) return null;
  const hit = await idbGet<CachedPayload<GroupSummary[]>>(`chat:${scopeKey}:groups`);
  return Array.isArray(hit?.data) ? hit.data : null;
}

export async function saveCachedGroups(scopeKey: string, groups: GroupSummary[]): Promise<void> {
  if (!scopeKey) return;
  await idbSet(`chat:${scopeKey}:groups`, { data: groups, syncedAt: Date.now() });
}

export async function loadCachedGroupDetail(
  scopeKey: string,
  groupId: string
): Promise<GroupDetail | null> {
  if (!scopeKey || !groupId) return null;
  const hit = await idbGet<CachedPayload<GroupDetail>>(`chat:${scopeKey}:detail:${groupId}`);
  return hit?.data ?? null;
}

export async function saveCachedGroupDetail(
  scopeKey: string,
  groupId: string,
  detail: GroupDetail
): Promise<void> {
  if (!scopeKey || !groupId) return;
  await idbSet(`chat:${scopeKey}:detail:${groupId}`, { data: detail, syncedAt: Date.now() });
}

export async function clearScopeCache(
  scopeKey: string,
  area: "memory" | "chat" | "all"
): Promise<void> {
  if (!scopeKey) return;
  if (area === "memory" || area === "all") {
    await idbDeletePrefix(`mem:${scopeKey}:`);
  }
  if (area === "chat" || area === "all") {
    await idbDeletePrefix(`chat:${scopeKey}:`);
  }
}
