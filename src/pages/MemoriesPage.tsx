import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  List,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MemoryItem, mobileApi } from "../api/mobileClient";
import { loadCachedMemories, saveCachedMemories } from "../api/localCache";
import { MobileMemoryStarfield } from "../components/MobileMemoryStarfield";

interface MemoriesPageProps {
  cacheKey?: string;
  revoked?: boolean;
  spaces: Array<{ space_id: string; name: string }>;
  active: boolean;
  revision: number;
  connected: boolean;
  connectError?: string;
  isTsnetMode?: boolean;
  onOpenConnect: () => void;
  openAddTrigger: number;
}

const KIND_LABELS: Record<string, string> = {
  fact: "事实",
  decision: "决策",
  experience: "经验",
  preference: "偏好",
  plan: "计划",
};

const CATEGORIES = [
  "项目进展",
  "技术方案",
  "个人偏好",
  "日程计划",
  "人际协作",
  "学习笔记",
  "其他事实",
];

export const MemoriesPage: React.FC<MemoriesPageProps> = ({
  cacheKey = "",
  revoked = false,
  spaces,
  active,
  revision,
  connected,
  connectError,
  isTsnetMode = false,
  onOpenConnect,
  openAddTrigger,
}) => {
  const [allMemories, setAllMemories] = useState<MemoryItem[]>([]);
  const [remoteSearchItems, setRemoteSearchItems] = useState<MemoryItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [space, setSpace] = useState("all");
  const [tab, setTab] = useState<"all" | "pinned" | "fused">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<MemoryItem | null>(null);
  const [viewMode, setViewMode] = useState<"starfield" | "list">(() => {
    try {
      return localStorage.getItem("edca_mobile_memory_view") === "list" ? "list" : "starfield";
    } catch {
      return "starfield";
    }
  });

  const switchViewMode = useCallback((next: "starfield" | "list") => {
    setViewMode(next);
    try {
      localStorage.setItem("edca_mobile_memory_view", next);
    } catch {
      // ignore
    }
  }, []);

  // Add memory modal
  const [showAdd, setShowAdd] = useState(false);
  const [newSummary, setNewSummary] = useState("");
  const [newText, setNewText] = useState("");
  const [newSpace, setNewSpace] = useState("personal");
  const [newCategory, setNewCategory] = useState("项目进展");
  const [newKeywords, setNewKeywords] = useState("");
  const [newPinned, setNewPinned] = useState(false);
  const [saving, setSaving] = useState(false);

  const allMemoriesRef = useRef<MemoryItem[]>([]);
  allMemoriesRef.current = allMemories;
  const generation = useRef(0);
  const lastFetch = useRef(0);
  const searchTimer = useRef<number | undefined>(undefined);

  // Instant cold-start hydration from IndexedDB
  useEffect(() => {
    if (revoked || !cacheKey) {
      if (revoked) {
        setAllMemories([]);
        setRemoteSearchItems(null);
        setSelected(null);
      }
      return;
    }
    let cancelled = false;
    void loadCachedMemories(cacheKey).then((cached) => {
      if (!cancelled && cached && cached.length > 0 && allMemoriesRef.current.length === 0) {
        setAllMemories(cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, revoked]);

  const syncIncremental = useCallback(async () => {
    if (!connected) return;
    const request = ++generation.current;
    lastFetch.current = Date.now();
    setLoading(true);
    setError("");
    try {
      let merged: MemoryItem[] | null = null;
      // Fast path for empty local cache: 1 single compressed round-trip instead of 4 serial requests.
      if (allMemoriesRef.current.length === 0) {
        const res = await mobileApi.listMemories({ space: "all", tab: "all" });
        if (request !== generation.current) return;
        merged = res.memories || [];
      } else {
        try {
          const man = await mobileApi.memoriesManifest();
          if (request !== generation.current) return;
          const manifestItems = Array.isArray(man?.items) ? man.items : [];
          const localMap = new Map(allMemoriesRef.current.map((m) => [m.memory_id, m]));
          const changedIds: string[] = [];
          for (const it of manifestItems) {
            const existing = localMap.get(it.memory_id);
            const localStamp = existing ? existing.updated_at || existing.created_at || "" : "";
            if (!existing || localStamp !== (it.updated_at || "") || Boolean(existing.pinned) !== Boolean(it.pinned)) {
              changedIds.push(it.memory_id);
            }
          }
          const fetchedMap = new Map<string, MemoryItem>();
          for (let i = 0; i < changedIds.length; i += 60) {
            const chunk = changedIds.slice(i, i + 60);
            const batchRes = await mobileApi.memoriesBatch(chunk);
            if (request !== generation.current) return;
            for (const m of batchRes.memories || []) {
              fetchedMap.set(m.memory_id, m);
            }
            // Progressive commit so partial downloads still appear immediately
            const partial = manifestItems
              .map((it) => fetchedMap.get(it.memory_id) || localMap.get(it.memory_id))
              .filter((m): m is MemoryItem => Boolean(m));
            setAllMemories(partial);
            if (cacheKey) void saveCachedMemories(cacheKey, partial);
          }
          merged = manifestItems
            .map((it) => fetchedMap.get(it.memory_id) || localMap.get(it.memory_id))
            .filter((m): m is MemoryItem => Boolean(m));
        } catch (manifestErr: any) {
          // Fallback for older desktop daemons without /api/memories/manifest yet
          const code = manifestErr?.code || "";
          const msg = String(manifestErr?.message || "");
          if (code === "operation_not_allowed" || msg.includes("404") || msg.includes("未授权或仅能在电脑端")) {
            const res = await mobileApi.listMemories({ space: "all", tab: "all" });
            if (request !== generation.current) return;
            merged = res.memories || [];
          } else {
            throw manifestErr;
          }
        }
      }
      if (request !== generation.current || !merged) return;
      setAllMemories(merged);
      if (cacheKey) void saveCachedMemories(cacheKey, merged);
      setSelected((prev) =>
        prev ? merged!.find((m) => m.memory_id === prev.memory_id) || null : null
      );
    } catch (e: any) {
      if (request === generation.current) setError(e?.message || "读取记忆失败");
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [connected, cacheKey]);

  const loadMemories = useCallback(async () => {
    window.clearTimeout(searchTimer.current);
    if (!connected) return;
    if (query.trim()) {
      const request = ++generation.current;
      setLoading(true);
      setError("");
      try {
        const res = await mobileApi.listMemories({ space, tab, q: query });
        if (request !== generation.current) return;
        setRemoteSearchItems(res.memories || []);
      } catch (e: any) {
        if (request === generation.current) setError(e?.message || "搜索记忆失败");
      } finally {
        if (request === generation.current) setLoading(false);
      }
      return;
    }
    setRemoteSearchItems(null);
    await syncIncremental();
  }, [connected, space, tab, query, syncIncremental]);

  // Sync full/incremental list only when connection or revision changes (NOT on space/tab filter changes!)
  useEffect(() => {
    if (!connected) return;
    void syncIncremental();
    return () => {
      ++generation.current;
    };
  }, [connected, revision, syncIncremental]);

  // Remote semantic search only when user enters a query
  useEffect(() => {
    if (!connected) return;
    if (!query.trim()) {
      setRemoteSearchItems(null);
      return;
    }
    searchTimer.current = window.setTimeout(() => void loadMemories(), 280);
    return () => {
      window.clearTimeout(searchTimer.current);
    };
  }, [connected, query, space, tab, loadMemories]);

  useEffect(() => {
    if (active && connected && lastFetch.current && Date.now() - lastFetch.current > 30000) {
      void syncIncremental();
    }
  }, [active, connected, syncIncremental]);

  const items = useMemo(() => {
    if (query.trim() && remoteSearchItems !== null) return remoteSearchItems;
    const qLower = query.trim().toLowerCase();
    return allMemories.filter((m) => {
      if (space !== "all" && m.space_id !== space) return false;
      if (tab === "pinned" && !m.pinned) return false;
      if (tab === "fused" && m.kind !== "fused") return false;
      if (qLower) {
        const hay = `${m.summary || ""} ${m.verbatim_quote || ""} ${(m.keywords || []).join(" ")} ${(m.entities || []).join(" ")}`.toLowerCase();
        return hay.includes(qLower);
      }
      return true;
    });
  }, [allMemories, remoteSearchItems, space, tab, query]);

  const consumed = useRef(openAddTrigger);
  useEffect(() => {
    if (openAddTrigger > consumed.current) {
      consumed.current = openAddTrigger;
      setShowAdd(true);
    }
  }, [openAddTrigger]);

  const handleTogglePin = async (m: MemoryItem) => {
    if (!connected) {
      setError("正在连接电脑，连上后才能修改置顶状态");
      return;
    }
    try {
      const res = await mobileApi.updateMemoryMeta(m.memory_id, { pinned: !m.pinned });
      if (res.memory) {
        const next = allMemoriesRef.current.map((x) => (x.memory_id === m.memory_id ? res.memory : x));
        setAllMemories(next);
        if (cacheKey) void saveCachedMemories(cacheKey, next);
        setSelected(res.memory);
      }
    } catch (e: any) {
      setError(e?.message || "更新置顶状态失败");
    }
  };

  const handleDelete = async (m: MemoryItem) => {
    if (!connected) {
      setError("正在连接电脑，连上后才能删除记忆");
      return;
    }
    if (!window.confirm("确定删除这条记忆吗？")) return;
    try {
      await mobileApi.deleteMemory(m.memory_id);
      const next = allMemoriesRef.current.filter((x) => x.memory_id !== m.memory_id);
      setAllMemories(next);
      if (cacheKey) void saveCachedMemories(cacheKey, next);
      if (selected?.memory_id === m.memory_id) setSelected(null);
    } catch (e: any) {
      setError(e?.message || "删除失败");
    }
  };

  const handleCreate = async () => {
    if (!connected) {
      setError("正在连接电脑，连上后才能保存新记忆");
      return;
    }
    const body = (newText || newSummary).trim();
    if (!body) return;
    setSaving(true);
    try {
      const kw = newKeywords
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await mobileApi.createMemory({
        space_id: newSpace,
        summary: (newSummary || body.slice(0, 100)).trim(),
        text: body,
        kind: "fact",
        category: newCategory,
        keywords: kw,
        pinned: newPinned,
      });
      if (res.memory) {
        const next = [res.memory, ...allMemoriesRef.current];
        setAllMemories(next);
        if (cacheKey) void saveCachedMemories(cacheKey, next);
        setSelected(res.memory);
      }
      setShowAdd(false);
      setNewSummary("");
      setNewText("");
      setNewKeywords("");
      setNewPinned(false);
    } catch (e: any) {
      setError(e?.message || "保存记忆失败");
    } finally {
      setSaving(false);
    }
  };

  const hasOfflineCache = !revoked && allMemories.length > 0;
  if (!connected && !hasOfflineCache) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: 24,
          textAlign: "center",
        }}
      >
        <Sparkles size={34} color="var(--accent)" />
        <div style={{ fontSize: 17, fontWeight: 600 }}>
          {isTsnetMode ? (connectError ? "电脑连接未就绪" : "尚未获得记忆库访问授权") : "尚未连接电脑端 EDCA"}
        </div>
        <div style={{ color: "var(--ink-secondary)", maxWidth: 340, lineHeight: 1.6 }}>
          {connectError ||
            (isTsnetMode
              ? "请在电脑端「设备互联」中为这台手机开启「允许访问记忆库」权限，或检查私网连接状态。"
              : "请先配置你的云服务器中转地址（或 Tailscale 内网地址）与访问令牌，即可同步浏览电脑端全部记忆。")}
        </div>
        <button className="btn-primary" onClick={onOpenConnect}>
          前往设备互联
        </button>
      </div>
    );
  }

  return (
    <div className={`split-layout ${selected ? "has-selection" : ""}`}>
      {viewMode === "starfield" ? (
        <MobileMemoryStarfield
          items={items}
          selected={selected}
          active={active}
          loading={loading}
          onSelect={setSelected}
          onSwitchToList={() => switchViewMode("list")}
          onRefresh={() => void loadMemories()}
          onOpenAdd={() => setShowAdd(true)}
          onTogglePin={(m) => void handleTogglePin(m)}
          onDelete={(m) => void handleDelete(m)}
        />
      ) : (
      <>
      {/* Left pane: Search & Memory list */}
      <div className="pane-left">
        <div style={{ padding: 12, borderBottom: "1px solid var(--border-hairline)", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "space-between" }}>
            <div className="m-view-seg" role="tablist" aria-label="记忆视图切换" style={{ flexShrink: 0 }}>
              <button
                role="tab"
                aria-selected={false}
                className="m-view-seg-btn"
                onClick={() => switchViewMode("starfield")}
              >
                <Sparkles size={13} /> 星海
              </button>
              <button role="tab" aria-selected={true} className="m-view-seg-btn active">
                <List size={13} /> 列表
              </button>
            </div>
            <button
              className="btn-primary"
              style={{ padding: "5px 10px", minHeight: 30, fontSize: 12 }}
              onClick={() => setShowAdd(true)}
            >
              <Plus size={14} /> 记一条
            </button>
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
              <Search
                size={15}
                style={{
                  position: "absolute",
                  left: 10,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--ink-muted)",
                }}
              />
              <input
                className="field-input"
                style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7 }}
                placeholder="语义搜索电脑端记忆..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void loadMemories();
                }}
              />
            </div>
            <button className="btn-ghost" onClick={() => void loadMemories()} title="刷新">
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <select
              className="field-select"
              style={{ width: "auto", padding: "5px 10px", fontSize: 12 }}
              value={space}
              onChange={(e) => setSpace(e.target.value)}
            >
              <option value="all">全部空间</option>
              {spaces.map((s) => (
                <option key={s.space_id} value={s.space_id}>
                  {s.name}
                </option>
              ))}
            </select>
            {(
              [
                ["all", "全部"],
                ["pinned", "置顶"],
                ["fused", "融合"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                className={tab === k ? "badge badge-accent" : "badge"}
                style={{ cursor: "pointer", padding: "4px 10px" }}
                onClick={() => setTab(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
          {error && <div style={{ color: "var(--status-err)", fontSize: 12 }}>{error}</div>}
        </div>

        <div className="scroll-y" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {!loading && items.length === 0 && (
            <div style={{ textAlign: "center", padding: 32, color: "var(--ink-muted)" }}>
              暂无匹配的记忆
            </div>
          )}
          {items.map((m) => {
            const active = selected?.memory_id === m.memory_id;
            return (
              <div
                key={m.memory_id}
                className="memory-card-item"
                onClick={() => setSelected(m)}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-hairline)"}`,
                  background: active ? "var(--bg-selected)" : "var(--bg-paper)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {m.pinned && <Pin size={13} color="var(--accent)" />}
                  {m.category && <span className="badge badge-accent">{m.category}</span>}
                  {m.kind && <span className="badge">{KIND_LABELS[m.kind] || m.kind}</span>}
                  <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--ink-muted)" }}>
                    {(m.updated_at || m.created_at || "").slice(0, 10)}
                  </span>
                </div>
                <div className="memory-card-summary">
                  {m.summary}
                </div>
                {Array.isArray(m.keywords) && m.keywords.length > 0 && (
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {m.keywords.slice(0, 4).map((kw) => (
                      <span key={kw} style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                        #{kw}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Center/Right detail pane */}
      <div className="pane-center">
        {!selected ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--ink-muted)",
              gap: 8,
              padding: 24,
            }}
          >
            <Bookmark size={28} />
            <div>点击左侧任意记忆查看详情</div>
          </div>
        ) : (
          <>
            <div
              style={{
                padding: "10px 14px",
                borderBottom: "1px solid var(--border-hairline)",
                display: "flex",
                alignItems: "center",
                gap: 8,
                background: "var(--bg-panel)",
              }}
            >
              <button
                className="btn-ghost mobile-only-back"
                style={{ padding: "6px 10px" }}
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={16} /> 返回
              </button>
              <span style={{ fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                记忆详情
              </span>
              <button className="btn-ghost" onClick={() => void handleTogglePin(selected)}>
                <Pin size={14} color={selected.pinned ? "var(--accent)" : undefined} />
                {selected.pinned ? "取消置顶" : "置顶"}
              </button>
              <button className="btn-danger" onClick={() => void handleDelete(selected)}>
                <Trash2 size={14} />
              </button>
            </div>

            <div className="scroll-y" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {selected.category && <span className="badge badge-accent">{selected.category}</span>}
                {selected.kind && <span className="badge">{KIND_LABELS[selected.kind] || selected.kind}</span>}
                {selected.source_agent && <span className="badge">来源: {selected.source_agent}</span>}
                {selected.created_at && <span className="badge">{selected.created_at.replace("T", " ").slice(0, 16)}</span>}
              </div>

              <div
                className="memory-detail-text"
                style={{
                  background: "var(--bg-paper)",
                  border: "1px solid var(--border-hairline)",
                  borderRadius: 12,
                  padding: 14,
                  fontSize: 15,
                  fontWeight: 600,
                }}
              >
                {selected.summary}
              </div>

              {selected.verbatim_quote && (
                <div
                  className="memory-detail-text"
                  style={{
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border-hairline)",
                    borderRadius: 12,
                    padding: 14,
                    whiteSpace: "pre-wrap",
                    fontSize: 13.5,
                    color: "var(--ink-secondary)",
                  }}
                >
                  {selected.verbatim_quote}
                </div>
              )}

              {Array.isArray(selected.keywords) && selected.keywords.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)", marginBottom: 6 }}>语义关键词</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {selected.keywords.map((kw) => (
                      <span key={kw} className="badge badge-accent">
                        #{kw}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(selected.entities) && selected.entities.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)", marginBottom: 6 }}>关联实体</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {selected.entities.map((ent) => (
                      <span key={ent} className="badge">
                        {ent}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      </>
      )}

      {/* Add Memory Modal */}
      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>记录新记忆到电脑端 EDCA</span>
              <button className="btn-ghost" style={{ padding: 6 }} onClick={() => setShowAdd(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>摘要标题</div>
                <input
                  className="field-input"
                  placeholder="一句话概括这条记忆..."
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                />
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>详细内容</div>
                <textarea
                  className="field-textarea"
                  rows={5}
                  placeholder="完整记录细节、结论或灵感..."
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>空间</div>
                  <select className="field-select" value={newSpace} onChange={(e) => setNewSpace(e.target.value)}>
                    {spaces.map((s) => (
                      <option key={s.space_id} value={s.space_id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>分类</div>
                  <select className="field-select" value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>关键词（逗号分隔）</div>
                <input
                  className="field-input"
                  placeholder="例如：EDCA, 手机端, 折叠屏"
                  value={newKeywords}
                  onChange={(e) => setNewKeywords(e.target.value)}
                />
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={newPinned} onChange={(e) => setNewPinned(e.target.checked)} />
                置顶此记忆
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => setShowAdd(false)}>
                取消
              </button>
              <button className="btn-primary" disabled={saving || !(newText.trim() || newSummary.trim())} onClick={() => void handleCreate()}>
                {saving ? "保存中..." : "保存到电脑端"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
