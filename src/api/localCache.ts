/**
 * Lightweight IndexedDB local cache for EDCA Mobile.
 * Scoped per desktop peer/server so switching desktops never mixes data,
 * and supports instant revocation cleanup when desktop denies access (403).
 */

import type { GroupDetail, GroupSummary, MemoryItem } from "./mobileClient";
import { readableSpaces, sameSpaces, type MemorySpace } from "./memorySpaces";
import { readableMemories } from "./memorySync";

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
      // Delete by key range without materializing other desktops' snapshots.
      tx.objectStore(STORE_NAME).delete(IDBKeyRange.bound(prefix, prefix + "\uffff"));
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface CachedPayload<T> {
  data: T;
  syncedAt: number;
}

interface SpaceSnapshot extends CachedPayload<MemorySpace[]> {
  projected?: boolean;
}

// Scope changes and snapshot writes must observe one another. An old batch
// that finishes just after a revocation may only persist still-authorized rows.
// The one-time migration also strips bodies and excluded spaces from older
// installations without waiting for their first online sync.
async function updateMemoryCache(scopeKey: string, change:
  { spaces: MemorySpace[] } | { snapshot: MemorySnapshot } | { migrate: true }
): Promise<void> {
  if (!scopeKey) return;
  const db = await openDB();
  if (!db) return;
  const prefix = "mem:" + scopeKey + ":";
  const success = await new Promise<boolean>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => resolve(false);
      const store = tx.objectStore(STORE_NAME);
      const previous = store.get(prefix + "spaces");
      previous.onsuccess = () => {
        const cached: SpaceSnapshot | undefined = previous.result;
        const old = readableSpaces(cached?.data);
        const spaces = "spaces" in change ? readableSpaces(change.spaces) : old;
        const allowed = new Set(spaces.map(s => s.space_id));
        if ("snapshot" in change) {
          // A revoked or signed-out profile no longer has a grant. A late
          // batch must not recreate one merely because the metadata is gone.
          if (!cached) return;
          const data = readableMemories(change.snapshot.data, allowed);
          store.put({ ...change.snapshot, data }, prefix + "items");
          return;
        }
        if ("migrate" in change && (!cached || cached.projected)) return;
        if (cached?.projected && JSON.stringify(old) === JSON.stringify(spaces)) return;
        store.put({ data: spaces, syncedAt: Date.now(), projected: true }, prefix + "spaces");
        if (cached?.projected && sameSpaces(old, allowed)) return; // rename only
        const request = store.get(prefix + "items");
        request.onsuccess = () => {
          const snapshot: MemorySnapshot | undefined = request.result;
          if (!snapshot) return;
          try {
            const data = readableMemories(snapshot.data, allowed);
            store.put({ data, syncedAt: snapshot.syncedAt, fullAt: snapshot.fullAt }, prefix + "items");
          } catch { store.delete(prefix + "items"); }
        };
      };
    } catch { resolve(false); }
  });
  // Never keep a known-stale previous snapshot if storage quota is exhausted.
  if (!success) await idbDeletePrefix(prefix);
}

export async function loadCachedSpaces(scopeKey: string): Promise<MemorySpace[] | null> {
  if (!scopeKey) return null;
  const hit = await idbGet<SpaceSnapshot>("mem:" + scopeKey + ":spaces");
  if (!hit) return null;
  if (!hit.projected) await updateMemoryCache(scopeKey, { migrate: true });
  return readableSpaces(hit.data);
}

export async function saveCachedSpaces(scopeKey: string, spaces: MemorySpace[]): Promise<void> {
  await updateMemoryCache(scopeKey, { spaces });
}

export interface MemorySnapshot extends CachedPayload<MemoryItem[]> {
  fullAt?: number;
}

export async function loadCachedMemorySnapshot(scopeKey: string): Promise<MemorySnapshot | null> {
  if (!scopeKey) return null;
  const hit = await idbGet<MemorySnapshot>(`mem:${scopeKey}:items`);
  return hit && Array.isArray(hit.data) ? hit : null;
}

export async function loadCachedMemories(scopeKey: string): Promise<MemoryItem[] | null> {
  return (await loadCachedMemorySnapshot(scopeKey))?.data ?? null;
}

export async function saveCachedMemories(scopeKey: string, items: MemoryItem[], fullAt = 0): Promise<void> {
  if (!scopeKey) return;
  await updateMemoryCache(scopeKey, { snapshot: { data: items, syncedAt: Date.now(), fullAt } });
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

// Logout invalidates read-only snapshots for this private-network account.
// Manual/QR profiles live in separate namespaces.
export function clearSignedOutMemory(): Promise<void> {
  return idbDeletePrefix("mem:tsnet:");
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
