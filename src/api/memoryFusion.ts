import type { FusionSource, MemoryFusion, MemoryItem, mobileApi } from "./mobileClient";

export function identifier(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.trim() === v;
}

export function isFusion(m: MemoryItem): boolean {
  return m.kind === "fused" || m.is_fused === true || m.source_agent === "edca_fusion" || !!m.fusion;
}

// A URL, title or similarly named record is never a source identifier.
export function fusionIds(m: MemoryItem): readonly string[] | null {
  const meta = m.fusion;
  const ids = meta?.source_ids;
  // A revision alone is not proof of lineage. Newer hosts can still export
  // historic summaries with only a partial list of source identifiers.
  if (m.kind !== "fused" || (m.status != null && m.status !== "active") || !identifier(m.revision) ||
      typeof meta?.auto_eligible !== "boolean" ||
      (meta.state !== "equivalent" && meta.state !== "complementary" && meta.state !== "review") ||
      (meta.strategy !== "merge_keep_sources" && meta.strategy !== "supersede_sources") || !Array.isArray(ids) ||
      ids.length < 2 || ids.length > 32 || ids.includes(m.memory_id) ||
      !ids.every(id => identifier(id) && id.length <= 160) || new Set(ids).size !== ids.length) return null;
  return ids;
}

export function canDeleteMemory(m: MemoryItem) {
  // Old desktops may interpret deletion as a change to the source message.
  return !isFusion(m) || !!fusionIds(m);
}

// Keep order and group membership, never sources[], weights, matching snippets,
// credentials or the host's internal curation data in the reading cache.
export function fusionMetadata(m: MemoryItem): MemoryFusion | null {
  const ids = fusionIds(m), meta = m.fusion;
  if (!ids || !meta || (meta.sources !== undefined && !sourcesFor(m, meta.sources))) return null;
  const kept: MemoryFusion = { source_ids: [...ids] };
  if (typeof meta.topic === "string") kept.topic = meta.topic;
  if (typeof meta.auto_eligible === "boolean") kept.auto_eligible = meta.auto_eligible;
  if (meta.strategy === "merge_keep_sources" || meta.strategy === "supersede_sources") kept.strategy = meta.strategy;
  if (meta.state === "equivalent" || meta.state === "complementary" || meta.state === "review") kept.state = meta.state;
  const groups = meta.source_groups;
  if (Array.isArray(groups) && groups.length === ids.length && groups.every(
    n => Number.isInteger(n) && n >= 1 && n <= ids.length)) {
    const count = new Set(groups).size;
    if (count === meta.evidence_groups && Math.max(...groups) === count) {
      kept.source_groups = [...groups];
      kept.evidence_groups = count;
    }
  }
  return kept;
}

export function withoutMemory(rows: MemoryItem[], item: MemoryItem) {
  // Deleting an original also invalidates any local summaries derived from it.
  return rows.filter(m => m.space_id !== item.space_id ||
    (m.memory_id !== item.memory_id && !m.fusion?.source_ids?.includes(item.memory_id)));
}

export class StaleFusion extends Error {
  constructor() { super("这条融合摘要已变化或不可用，请刷新记忆库后核对"); }
}

function sourcesFor(item: MemoryItem, sources: unknown): FusionSource[] | null {
  const ids = fusionIds(item);
  if (!ids || !Array.isArray(sources) || sources.length !== ids.length) return null;
  const result: FusionSource[] = [];
  for (let i = 0; i < ids.length; i++) {
    const m = sources[i] as MemoryItem;
    if (!m || m.memory_id !== ids[i] || m.space_id !== item.space_id ||
        isFusion(m) || m.deleted_at != null || (m.status != null && m.status !== "active") ||
        typeof m.summary !== "string" || (m.verbatim_quote != null && typeof m.verbatim_quote !== "string") ||
        (!m.summary.trim() && !m.verbatim_quote?.trim())) return null;
    result.push({
      memory_id: m.memory_id, space_id: m.space_id, summary: m.summary,
      verbatim_quote: m.verbatim_quote || undefined,
      source_agent: typeof m.source_agent === "string" ? m.source_agent : undefined,
      recorded_at: typeof m.recorded_at === "string" ? m.recorded_at : undefined,
      kind: typeof m.kind === "string" ? m.kind : undefined,
    });
  }
  return result;
}

export function cachedFusionSources(item: MemoryItem, rows: MemoryItem[]): FusionSource[] | null {
  const ids = fusionIds(item);
  if (!ids) return null;
  const wanted = new Set(ids);
  const local = new Map<string, MemoryItem>();
  for (const row of rows) {
    if (row.space_id !== item.space_id || !wanted.has(row.memory_id)) continue;
    if (local.has(row.memory_id)) return null;
    local.set(row.memory_id, row);
  }
  return sourcesFor(item, ids.map(id => local.get(id)));
}

export async function onlineFusionSources(api: Pick<typeof mobileApi, "memoriesBatch">,
                                          item: MemoryItem, signal: AbortSignal): Promise<FusionSource[]> {
  const ids = fusionIds(item);
  if (!ids) throw new StaleFusion();
  if (signal.aborted) throw new DOMException("已取消核对", "AbortError");
  const response = await api.memoriesBatch([item.memory_id], signal);
  if (signal.aborted) throw new DOMException("已取消核对", "AbortError");
  const rows = response?.memories;
  const fresh = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  const updatedIds = fresh && fusionIds(fresh);
  if (!fresh || fresh.memory_id !== item.memory_id || fresh.space_id !== item.space_id ||
      fresh.revision !== item.revision || fresh.deleted_at != null ||
      (fresh.status != null && fresh.status !== "active") || !updatedIds ||
      updatedIds.length !== ids.length || !updatedIds.every((id, i) => id === ids[i])) throw new StaleFusion();
  const result = sourcesFor(item, fresh.fusion?.sources);
  if (!result) throw new StaleFusion();
  return result;
}
