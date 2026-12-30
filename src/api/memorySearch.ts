import type { MemoryItem } from "./mobileClient";
import { recordedTime } from "./memorySync";
import { isFusion } from "./memoryFusion";

export type MemoryTab = "all" | "pinned" | "fused";
export type MemoryScope = "all" | "decision" | "pending" | "confirmed";
export interface MemoryFilter {
  scope: MemoryScope;
  tag: string;
  local: boolean;
  fold: boolean;
}

export const defaultFilter: MemoryFilter = { scope: "all", tag: "", local: false, fold: false };
export const scopeNames: Record<MemoryScope, string> = {
  all: "全部状态", decision: "决策与约定", pending: "待确认", confirmed: "已确认",
};
export const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase();
export const pending = (m: MemoryItem) => m.status === "pending_confirm";
export const confirmed = (m: MemoryItem) => !isFusion(m) && !pending(m) && m.curation_status === "user_confirmed";

const fields = new WeakMap<MemoryItem, { tags: string[]; text?: string }>();

// Memory rows are immutable. A changed row gets a fresh object and is therefore
// indexed again. Old text falls out of the WeakMap with the last owning view.
function indexed(m: MemoryItem) {
  let index = fields.get(m);
  if (!index) {
    const tags = [...new Set([...(m.entities || []), ...(m.keywords || [])].map(normalize).filter(Boolean))];
    index = { tags };
    fields.set(m, index);
  }
  return index;
}

export function matchesScope(m: MemoryItem, space: string, tab: MemoryTab, filter: MemoryFilter) {
  if (space !== "all" && m.space_id !== space) return false;
  if (tab === "pinned" && !m.pinned) return false;
  if (tab === "fused" && !isFusion(m)) return false;
  if (filter.scope === "pending" && !pending(m)) return false;
  if (filter.scope === "confirmed" && !confirmed(m)) return false;
  if (filter.scope === "decision" && (pending(m) || isFusion(m) ||
      !(m.kind === "decision" || ["项目约定","项目决策"].includes(m.category || "")))) return false;
  return !filter.tag || indexed(m).tags.includes(normalize(filter.tag));
}

export function tagOptions(rows: MemoryItem[], space: string) {
  const tags = new Map<string, { label: string; count: number }>();
  for (const m of rows) {
    if (space !== "all" && space !== m.space_id) continue;
    const seen = new Set<string>();
    for (const raw of [...(m.entities || []), ...(m.keywords || [])]) {
      const value = normalize(raw);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      const entry = tags.get(value);
      if (entry) entry.count++;
      else tags.set(value, { label: raw.trim(), count: 1 });
    }
  }
  return Array.from(tags.values()).sort((a,b) => b.count-a.count);
}

// Desktop semantic search returns a bounded top-K. It is complementary to the
// complete local text matches and must never replace or truncate them.
export function memoryResults(local: MemoryItem[], remote: MemoryItem[] | null,
                              query: string, space: string, tab: MemoryTab, filter: MemoryFilter) {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const rows: MemoryItem[] = [];
  const semantic = new Set<string>();
  const seen = new Set<string>();
  for (const m of local) {
    if (!matchesScope(m, space, tab, filter)) continue;
    if (terms.length) {
      const index = indexed(m);
      if (index.text === undefined) {
        index.text = normalize([m.summary, m.verbatim_quote, m.category, ...index.tags].join(" "));
      }
      if (!terms.every(term => index.text!.includes(term))) continue;
    }
    rows.push(m);
    seen.add(m.memory_id);
  }
  if (terms.length && !filter.local && remote) {
    for (const m of remote) {
      if (seen.has(m.memory_id) || !matchesScope(m, space, tab, filter)) continue;
      seen.add(m.memory_id);
      semantic.add(m.memory_id);
      rows.push(m);
    }
  }
  return { rows, semantic };
}

const eventText = /打卡|签到|第[一二三四五六七八九十\d]+次|今天|本次|这次|刚才|昨天|本周/;
export type ReadGroup = { first: MemoryItem; rest: MemoryItem[] };

function sameHour(a?: string, b?: string) {
  return Boolean(a && b && a.slice(0,10) === b.slice(0,10) &&
    Math.abs(Date.parse(a) - Date.parse(b)) <= 3600000);
}

// An explicit display preference only. Read groups never change stored rows,
// starfield links, sync ids or which individual row a mutation targets.
export function readGroups(items: MemoryItem[], fold: boolean): ReadGroup[] {
  if (!fold) return items.map(first => ({first, rest:[]}));
  const buckets = new Map<string, ReadGroup[]>();
  const groups: ReadGroup[] = [];
  for (const row of items) {
    const quote = row.verbatim_quote || "";
    if (row.status !== "active" || row.speaker !== "user" || quote.length < 12 || eventText.test(quote) ||
        row.valid_to || row.supersedes_id || isFusion(row) || (row.modality && !["actual","current"].includes(row.modality))) {
      groups.push({ first: row, rest: [] });
      continue;
    }
    const signature = JSON.stringify([row.space_id, row.category, row.kind, row.modality, row.summary, quote, row.pinned,
      row.keywords, row.entities, row.curation_status, row.source_agent, row.importance, row.confidence]);
    const candidates = buckets.get(signature) || [];
    const group = candidates.find(({first}) => sameHour(recordedTime(first), recordedTime(row)) &&
      sameHour(first.effective_at || recordedTime(first), row.effective_at || recordedTime(row)));
    if (group) group.rest.push(row);
    else {
      const next = { first: row, rest: [] };
      candidates.push(next);
      buckets.set(signature, candidates);
      groups.push(next);
    }
  }
  return groups;
}
