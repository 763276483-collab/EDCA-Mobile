import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/pages-memories.css";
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
import { useRefreshPulse, type RailAction } from "../api/railActions";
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
  onRailActions?: (actions: RailAction[]) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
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
  onRailActions,
  onRegisterBackHandler,
}) => {
  const refreshPulse = useRefreshPulse(680);
  const starfieldBackRef = useRef<(() => boolean) | null>(null);
  const [allMemories, setAllMemories] = useState<MemoryItem[]>([]);
  const [remoteSearchItems, setRemoteSearchItems] = useState<MemoryItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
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
  const searchGeneration = useRef(0);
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
      const request = ++searchGeneration.current;
      setSearching(true);
      setError("");
      try {
        const res = await mobileApi.listMemories({ space, tab, q: query });
        if (request !== searchGeneration.current) return;
        setRemoteSearchItems(res.memories || []);
      } catch (e: any) {
        if (request === searchGeneration.current) setError(e?.message || "搜索记忆失败");
      } finally {
        if (request === searchGeneration.current) setSearching(false);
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

  // While the query is in flight use the scoped local matches, never an old result.
  useEffect(() => {
    setRemoteSearchItems(null);
    setSearching(false);
    if (!connected || revoked || !query.trim()) return;
    searchTimer.current = window.setTimeout(() => void loadMemories(), 280);
    return () => {
      ++searchGeneration.current;
      window.clearTimeout(searchTimer.current);
    };
  }, [connected, revoked, query, space, tab, loadMemories, revision]);

  useEffect(() => {
    if (active && connected && lastFetch.current && Date.now() - lastFetch.current > 30000) {
      void syncIncremental();
    }
  }, [active, connected, syncIncremental]);

  const items = useMemo(() => {
    if (revoked) return [];
    const remote = connected && query.trim() && remoteSearchItems !== null;
    const qLower = query.trim().toLowerCase();
    return (remote ? remoteSearchItems! : allMemories).filter((m) => {
      if (space !== "all" && m.space_id !== space) return false;
      if (tab === "pinned" && !m.pinned) return false;
      if (tab === "fused" && m.kind !== "fused" && !m.is_fused && !m.fusion?.source_ids?.length) return false;
      if (qLower && !remote) {
        const hay = `${m.summary || ""} ${m.verbatim_quote || ""} ${(m.keywords || []).join(" ")} ${(m.entities || []).join(" ")}`.toLowerCase();
        return hay.includes(qLower);
      }
      return true;
    });
  }, [allMemories, remoteSearchItems, space, tab, query, connected, revoked]);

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
        setRemoteSearchItems(prev => prev?.map(x => x.memory_id === m.memory_id ? res.memory : x) ?? null);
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
      setRemoteSearchItems(prev => prev?.filter(x => x.memory_id !== m.memory_id) ?? null);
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

  const railHandlersRef = useRef({
    openAdd: () => setShowAdd(true),
    toggleView: () => switchViewMode(viewMode === "starfield" ? "list" : "starfield"),
    refresh: () => {
      refreshPulse.trigger();
      void loadMemories();
    },
    closeSelected: () => setSelected(null),
    togglePin: () => {
      if (selected) void handleTogglePin(selected);
    },
    deleteSelected: () => {
      if (selected) void handleDelete(selected);
    },
  });
  railHandlersRef.current = {
    openAdd: () => setShowAdd(true),
    toggleView: () => switchViewMode(viewMode === "starfield" ? "list" : "starfield"),
    refresh: () => {
      refreshPulse.trigger();
      void loadMemories();
    },
    closeSelected: () => setSelected(null),
    togglePin: () => {
      if (selected) void handleTogglePin(selected);
    },
    deleteSelected: () => {
      if (selected) void handleDelete(selected);
    },
  };

  const backStateRef = useRef({ showAdd, selected });
  backStateRef.current = { showAdd, selected };

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      const s = backStateRef.current;
      if (s.showAdd) {
        setShowAdd(false);
        return true;
      }
      if (starfieldBackRef.current?.()) {
        return true;
      }
      if (s.selected) {
        setSelected(null);
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler]);

  const selectedId = selected?.memory_id || "";
  const selectedPinned = Boolean(selected?.pinned);
  const busyLoading = loading || searching;
  const isRefreshSpinning = busyLoading || refreshPulse.pulsing;

  useEffect(() => {
    if (!onRailActions) return;
    if (selectedId) {
      onRailActions([
        {
          id: "mem-back",
          label: "返回",
          title: "返回记忆列表",
          icon: <ArrowLeft size={16} />,
          onClick: () => railHandlersRef.current.closeSelected(),
          outerOnly: viewMode === "list",
        },
        {
          id: "mem-pin",
          label: selectedPinned ? "已顶" : "置顶",
          title: selectedPinned ? "取消置顶" : "置顶此记忆",
          icon: <Pin size={15} />,
          active: selectedPinned,
          tone: selectedPinned ? "accent" : "default",
          disabled: !connected,
          onClick: () => railHandlersRef.current.togglePin(),
        },
        {
          id: "mem-del",
          label: "删除",
          title: "删除此记忆",
          icon: <Trash2 size={15} />,
          tone: "danger",
          disabled: !connected,
          onClick: () => railHandlersRef.current.deleteSelected(),
        },
        {
          id: "mem-add-detail",
          label: "记一条",
          title: "记录新记忆",
          icon: <Plus size={16} />,
          tone: "primary",
          disabled: !connected,
          onClick: () => railHandlersRef.current.openAdd(),
        },
      ]);
      return;
    }

    onRailActions([
      {
        id: "mem-add",
        label: "记一条",
        title: "新增记忆",
        icon: <Plus size={17} />,
        tone: "primary",
        disabled: !connected,
        onClick: () => railHandlersRef.current.openAdd(),
      },
      {
        id: "mem-view",
        label: viewMode === "starfield" ? "列表" : "星空",
        title: viewMode === "starfield" ? "切换到列表视图" : "切换到记忆星空",
        icon: viewMode === "starfield" ? <List size={15} /> : <Sparkles size={15} />,
        tone: "accent",
        onClick: () => railHandlersRef.current.toggleView(),
      },
      {
        id: "mem-refresh",
        label: "刷新",
        title: "同步电脑端记忆库",
        icon: <RefreshCw size={15} />,
        spinning: isRefreshSpinning,
        disabled: !connected || loading,
        onClick: () => railHandlersRef.current.refresh(),
      },
    ]);
  }, [onRailActions, connected, viewMode, selectedId, selectedPinned, loading, isRefreshSpinning]);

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
        <button className="btn btn-primary" onClick={onOpenConnect}>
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
          loading={loading || searching}
          connected={connected}
          error={error}
          query={query}
          space={space}
          spaces={spaces}
          tab={tab}
          onQuery={setQuery}
          onSpace={setSpace}
          onAll={() => { setTab("all"); setQuery(""); }}
          onSelect={setSelected}
          onSwitchToList={() => switchViewMode("list")}
          onRefresh={() => railHandlersRef.current.refresh()}
          onTogglePin={(m) => void handleTogglePin(m)}
          onDelete={(m) => void handleDelete(m)}
          backHandlerRef={starfieldBackRef}
        />
      ) : (
      <>
      {/* Left pane: Search & Memory list */}
      <div className="pane-left">
        <div className="m-mem-head">
          <div className="m-mem-head-top outer-rail-moved">
            <div className="m-view-seg" role="tablist" aria-label="记忆视图切换" style={{ flexShrink: 0 }}>
              <button
                role="tab"
                aria-selected={false}
                className="m-view-seg-btn"
                onClick={() => switchViewMode("starfield")}
              >
                <Sparkles size={13} /> 星空
              </button>
              <button role="tab" aria-selected={true} className="m-view-seg-btn active">
                <List size={13} /> 列表
              </button>
            </div>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => setShowAdd(true)}
            >
              <Plus size={14} /> 记一条
            </button>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <div className="m-mem-search">
              <Search size={16} />
              <input
                className="field-input"
                placeholder="语义搜索电脑端记忆..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void loadMemories();
                }}
              />
            </div>
            <button className="btn btn-ghost btn-icon outer-rail-moved" onClick={() => railHandlersRef.current.refresh()} title="刷新" aria-label="刷新">
              <RefreshCw size={15} className={isRefreshSpinning ? "spin" : ""} />
            </button>
          </div>

          <div className="m-mem-filters">
            <select
              className="field-select"
              value={space}
              onChange={(e) => setSpace(e.target.value)}
              aria-label="记忆空间"
            >
              <option value="all">全部空间</option>
              {spaces.map((s) => (
                <option key={s.space_id} value={s.space_id}>
                  {s.name}
                </option>
              ))}
            </select>
            <div className="m-mem-tabs" role="tablist" aria-label="记忆筛选">
              {(
                [
                  ["all", "全部"],
                  ["pinned", "置顶"],
                  ["fused", "融合"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={tab === k}
                  className={`m-mem-tab ${tab === k ? "active" : ""}`}
                  onClick={() => setTab(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          {error && <div className="m-mem-error">{error}</div>}
        </div>

        <div className="scroll-y m-mem-list">
          {!loading && !searching && items.length === 0 && (
            <div className="empty">
              <div className="empty-icon"><Search size={22} /></div>
              <div className="empty-title">暂无匹配的记忆</div>
              <div className="empty-hint">换个关键词，或切换到「全部」筛选再试</div>
            </div>
          )}
          {items.map((m) => {
            const active = selected?.memory_id === m.memory_id;
            return (
              <div
                key={m.memory_id}
                className={`memory-card-item m-mem-card ${active ? "active" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelected(m)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(m); } }}
              >
                <div className="m-mem-card-head">
                  {m.pinned && <Pin size={13} color="var(--accent)" />}
                  {m.category && <span className="badge badge-accent">{m.category}</span>}
                  {m.kind && <span className="badge">{KIND_LABELS[m.kind] || m.kind}</span>}
                  <span className="m-mem-card-date">
                    {(m.updated_at || m.created_at || "").slice(0, 10)}
                  </span>
                </div>
                <div className="memory-card-summary">
                  {m.summary}
                </div>
                {Array.isArray(m.keywords) && m.keywords.length > 0 && (
                  <div className="m-mem-card-kw">
                    {m.keywords.slice(0, 4).map((kw) => (
                      <span key={kw}>#{kw}</span>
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
          <div className="empty" style={{ flex: 1 }}>
            <div className="empty-icon"><Bookmark size={24} /></div>
            <div className="empty-title">点击任意记忆查看详情</div>
          </div>
        ) : (
          <>
            <div className="m-mem-detail-head">
              <button
                className="btn btn-ghost btn-sm mobile-only-back outer-rail-moved"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={16} /> 返回
              </button>
              <span className="m-mem-detail-title">记忆详情</span>
              <button className={`btn btn-sm outer-rail-moved ${selected.pinned ? "btn-primary" : "btn-ghost"}`} onClick={() => void handleTogglePin(selected)}>
                <Pin size={14} />
                {selected.pinned ? "已置顶" : "置顶"}
              </button>
              <button className="btn btn-danger btn-sm btn-icon outer-rail-moved" aria-label="删除记忆" onClick={() => void handleDelete(selected)}>
                <Trash2 size={14} />
              </button>
            </div>

            <div className="scroll-y m-mem-detail">
              <div className="m-mem-chips">
                {selected.category && <span className="badge badge-accent">{selected.category}</span>}
                {selected.kind && <span className="badge">{KIND_LABELS[selected.kind] || selected.kind}</span>}
                {selected.source_agent && <span className="badge">来源: {selected.source_agent}</span>}
                {selected.created_at && <span className="badge">{selected.created_at.replace("T", " ").slice(0, 16)}</span>}
              </div>

              <div className="memory-detail-text m-mem-summary">{selected.summary}</div>

              {selected.verbatim_quote && (
                <div className="memory-detail-text m-mem-quote">{selected.verbatim_quote}</div>
              )}

              {Array.isArray(selected.keywords) && selected.keywords.length > 0 && (
                <div>
                  <div className="m-mem-section-label">语义关键词</div>
                  <div className="m-mem-chips">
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
                  <div className="m-mem-section-label">关联实体</div>
                  <div className="m-mem-chips">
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
          <div className="modal-card" role="dialog" aria-label="新增记忆" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>新增记忆</span>
              <button className="btn btn-ghost btn-icon" aria-label="关闭" onClick={() => setShowAdd(false)}>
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
                <label className="field">
                  <span className="label">空间</span>
                  <select className="field-select" value={newSpace} onChange={(e) => setNewSpace(e.target.value)}>
                    {spaces.map((s) => (
                      <option key={s.space_id} value={s.space_id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="label">分类</span>
                  <select className="field-select" value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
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
              <label className="m-mem-check">
                <input type="checkbox" checked={newPinned} onChange={(e) => setNewPinned(e.target.checked)} />
                置顶此记忆
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowAdd(false)}>
                取消
              </button>
              <button className="btn btn-primary" disabled={saving || !(newText.trim() || newSummary.trim())} onClick={() => void handleCreate()}>
                {saving ? "保存中..." : "保存到电脑端"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
