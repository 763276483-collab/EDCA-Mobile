export interface MemorySpace {
  space_id: string;
  name: string;
}

// A linked desktop can return an exclusion marker instead of a name. Never
// treat that marker as a grant, even alongside a duplicate full record.
export function readableSpaces(input: unknown): MemorySpace[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Map<string, MemorySpace>();
  const denied = new Set<string>();
  for (const item of input) {
    const id = item?.space_id;
    if (typeof id !== "string" || !id || id.trim() !== id || id === "all") continue;
    if (item.excluded || item.deleted_at != null || typeof item.name !== "string" || !item.name.trim()) {
      denied.add(id);
      allowed.delete(id);
    } else if (!denied.has(id)) {
      allowed.set(id, { space_id: id, name: item.name });
    }
  }
  return [...allowed.values()];
}

export function sameSpaces(spaces: MemorySpace[], ids: ReadonlySet<string>) {
  return spaces.length === ids.size && spaces.every(s => ids.has(s.space_id));
}
