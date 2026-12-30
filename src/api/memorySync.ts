import type { MemoryItem, MemoryManifestItem, mobileApi } from "./mobileClient";

import { fusionMetadata, identifier, isFusion } from "./memoryFusion";

export type MemorySource = Pick<typeof mobileApi, "listMemories" | "memoriesManifest" | "memoriesBatch">;
export const FULL_RECHECK_MS = 5 * 60 * 1000;
export const MANIFEST_RECHECK_MS = 30 * 1000;

export function recordedTime(item: MemoryItem): string {
  return item.recorded_at || item.created_at || item.updated_at || "";
}

export function localStamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso.slice(0, 16).replace("T", " ");
  const pad = (v: number) => String(v).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth()+1) + "-" + pad(d.getDate()) +
    " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

export function isMemoryDenied(error: any): boolean {
  return error?.status === 401 || error?.status === 403 ||
    ["device_not_authorized", "blocked_private_mode", "unauthorized_or_paused"].includes(error?.code || error?.message);
}

function tooLarge(error: any): boolean {
  return error?.status === 413 || error?.code === "response_too_large" || error?.message === "response_too_large";
}

const text = (v: unknown) => typeof v === "string" ? v : undefined;
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const strings = (v: unknown) => Array.isArray(v) ? v.filter(s => typeof s === "string") as string[] : [];
const inScope = (space: string, allowed?: ReadonlySet<string>) => !allowed || allowed.has(space);

// Apply the same allowlist to online reads, old on-device snapshots and writes.
// Fusion source bodies belong only to the explicitly opened detail.
export function readableMemories(input: MemoryItem[], allowed?: ReadonlySet<string>): MemoryItem[] {
  if (!Array.isArray(input)) throw Error("记忆数据格式异常，请重新刷新");
  const unique = new Map<string, MemoryItem>();
  for (const m of input) {
    if (!identifier(m?.memory_id) || !identifier(m.space_id)) throw Error("记忆数据格式异常，请重新刷新");
    if (!inScope(m.space_id, allowed)) continue;
    if (m.deleted_at != null || (m.status != null && !["active", "pending_confirm"].includes(m.status))) continue;
    if (unique.has(m.memory_id)) throw Error("记忆编号重复，请重新刷新");
    if ((m.summary != null && typeof m.summary !== "string") ||
        (m.verbatim_quote != null && typeof m.verbatim_quote !== "string") ||
        (m.revision != null && !identifier(m.revision))) throw Error("记忆数据格式异常，请重新刷新");
    const fused = isFusion(m);
    unique.set(m.memory_id, {
      memory_id: m.memory_id, space_id: m.space_id, revision: text(m.revision),
      summary: m.summary || "", verbatim_quote: fused ? undefined : text(m.verbatim_quote),
      category: text(m.category), kind: text(m.kind), source_agent: text(m.source_agent), speaker: text(m.speaker),
      recorded_at: text(m.recorded_at), updated_at: text(m.updated_at), created_at: text(m.created_at),
      effective_at: text(m.effective_at), valid_to: text(m.valid_to), status: text(m.status),
      modality: text(m.modality), supersedes_id: text(m.supersedes_id),
      keywords: strings(m.keywords), entities: strings(m.entities),
      importance: number(m.importance), confidence: number(m.confidence), pinned: m.pinned === true,
      curation_status: fused ? undefined : text(m.curation_status),
      is_fused: fused, fusion: fused ? fusionMetadata(m) : null,
    });
  }
  return Array.from(unique.values());
}

// A bounded semantic result may observe an edit before the periodic manifest.
// It can invalidate an old version, never establish membership in the full
// collection. The manifest and batch still decide what replaces that row.
export function pruneObservedEdits(current: MemoryItem[], observed: MemoryItem[]): MemoryItem[] {
  const versions = new Map(observed.filter(row => row.revision).map(row => [row.memory_id, row]));
  if (!versions.size) return current;
  const edited = new Set<string>();
  for (const row of current) {
    const remote = versions.get(row.memory_id);
    if (remote && (remote.space_id !== row.space_id || remote.revision !== row.revision))
      edited.add(row.memory_id);
  }
  if (!edited.size) return current;
  return current.filter(row => !edited.has(row.memory_id) &&
    !row.fusion?.source_ids?.some(id => edited.has(id)));
}

export function planSync(items: MemoryManifestItem[], current: MemoryItem[], full: boolean,
                         allowed?: ReadonlySet<string>) {
  const byId = new Map(current.map(row => [row.memory_id, row]));
  const manifest = new Map<string, MemoryManifestItem>();
  const ids: string[] = [];
  const changes: string[] = [];
  const retainedIds = new Set<string>();
  for (const entry of items) {
    const id = entry?.memory_id;
    if (!identifier(id) || manifest.has(id) ||
        (entry.space_id != null && !identifier(entry.space_id)) ||
        (entry.revision != null && !identifier(entry.revision))) throw Error("同步清单不完整，请稍后刷新");
    manifest.set(id, entry);
    if (entry.space_id && !inScope(entry.space_id, allowed)) continue;
    ids.push(id);
    const cached = byId.get(id);
    const local = cached?.updated_at || cached?.recorded_at || cached?.created_at;
    // Revisions are opaque. Never infer their order or parse a host-specific
    // prefix. Older desktops compare their recording time and the pin flag.
    const sameVersion = entry.revision || cached?.revision
      ? entry.revision === cached?.revision
      : !!local && local === (entry.updated_at || entry.created_at);
    const same = cached && sameVersion && inScope(cached.space_id, allowed) &&
      (!entry.space_id || cached.space_id === entry.space_id) && !!cached.pinned === !!entry.pinned;
    if (same) retainedIds.add(id);
    if (full || !same) changes.push(id);
  }
  const retained = current.filter(row => retainedIds.has(row.memory_id));
  const unchanged = !changes.length && ids.length === current.length && ids.every((id,i) => id === current[i].memory_id);
  return { byId, ids, changes, retained, unchanged, manifest };
}

export interface SyncOptions {
  full: boolean;
  valid: () => boolean;
  allowed?: ReadonlySet<string>;
  signal?: AbortSignal;
  onPruned?: (rows: MemoryItem[]) => void | Promise<void>;
  onProgress?: (loaded: number, total: number) => void;
}

export async function syncMemoryRows(api: MemorySource, current: MemoryItem[], options: SyncOptions) {
  const { allowed, signal } = options;
  const check = () => { if (signal?.aborted || !options.valid()) throw Error("同步已取消"); };
  const all = async () => {
    check();
    const response = await api.listMemories({ space: "all", tab: "all" }, signal);
    check();
    return { rows: readableMemories(response.memories, allowed), full: true };
  };
  check();
  // Manual and periodic full reads keep timestamp-only hosts compatible.
  // Once every cached row is versioned a manifest is sufficient even then.
  const full = !current.length || (options.full && current.some(m => !m.revision));
  if (full) {
    try { return await all(); }
    catch (error) {
      if (isMemoryDenied(error) || !tooLarge(error)) throw error;
      check();
    }
  }
  let manifest;
  try {
    manifest = await api.memoriesManifest(signal);
  } catch (err: any) {
    check();
    if (!full && !isMemoryDenied(err) && (err?.status === 404 || err?.code === "operation_not_allowed" ||
        /\b404\b/.test(err?.message || ""))) return await all();
    throw err;
  }
  check();
  if (!Array.isArray(manifest?.items) ||
      (manifest.total !== undefined && manifest.total !== manifest.items.length)) {
    throw Error("同步清单不完整，请稍后刷新");
  }
  const plan = planSync(manifest.items, current, full, allowed);
  if (plan.unchanged) return { rows: current, full };
  if (plan.retained.length < current.length) {
    // Invalidate the view and on-device snapshot before the next network
    // request. Cancellation or a failed batch must not bring old rows back.
    await options.onPruned?.(plan.retained);
    check();
  }

  const changed = new Set(plan.changes);
  const fetched = new Map<string, MemoryItem>();
  let loaded = 0;
  const getChunk = async (ids: string[]): Promise<void> => {
    check();
    let response;
    try {
      response = await api.memoriesBatch(ids, signal);
    } catch (error) {
      check();
      if (!isMemoryDenied(error) && tooLarge(error) && ids.length > 1) {
        const split = Math.ceil(ids.length / 2);
        await getChunk(ids.slice(0, split));
        await getChunk(ids.slice(split));
        return;
      }
      throw error;
    }
    check();
    const requested = new Set(ids);
    for (const row of readableMemories(response.memories, allowed)) {
      if (!requested.has(row.memory_id)) continue;
      const expected = plan.manifest.get(row.memory_id)!;
      if ((expected.space_id && row.space_id !== expected.space_id) ||
          (expected.revision && row.revision !== expected.revision))
        throw Error("同步期间记忆有变化，请刷新后核对");
      fetched.set(row.memory_id, row);
    }
    loaded += ids.length;
    options.onProgress?.(loaded, plan.changes.length);
  };
  for (let i = 0; i < plan.changes.length; i += 60) await getChunk(plan.changes.slice(i, i + 60));
  check();
  // Missing batch entries may have been deleted while the read was in flight.
  const rows = plan.ids.map(id => changed.has(id) ? fetched.get(id) : plan.byId.get(id))
    .filter((m): m is MemoryItem => !!m);
  return { rows, full };
}
