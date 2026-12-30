import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "../styles/pages-memories.css";
import {
  ArrowLeft,
  List,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  SlidersHorizontal,
  LockKeyhole,
  Trash2,
  X,
} from "lucide-react";
import { MemoryItem, mobileApi } from "../api/mobileClient";
import { readableSpaces } from "../api/memorySpaces";
import { useMemorySync } from "../api/useMemorySync";
import { canDeleteMemory, isFusion, onlineFusionSources, StaleFusion, withoutMemory } from "../api/memoryFusion";
import { FusionSources } from "../components/FusionSources";
import { isMemoryDenied, pruneObservedEdits, readableMemories, recordedTime, localStamp } from "../api/memorySync";
import { confirmed, defaultFilter, memoryResults, pending, scopeNames, type MemoryFilter, type MemoryTab } from "../api/memorySearch";
import { MemoryFilterSheet } from "../components/MemoryFilterSheet";
import { MemoryList } from "../components/MemoryList";
import { MemoryOverview } from "../components/MemoryOverview";
import { useRefreshPulse, type RailAction } from "../api/railActions";
import { MobileMemoryStarfield } from "../components/MobileMemoryStarfield";
import { SelectField } from "../components/SelectField";
import "../styles/memory-focus.css";

interface MemoriesPageProps {
  cacheKey?: string;
  revoked?: boolean;
  onDenied: () => void;
  onCheckSpaces: (allowed: ReadonlySet<string>) => Promise<boolean>;
  spaces: Array<{ space_id: string; name: string }>;
  checkingSpaces?: boolean;
  active: boolean;
  revision: number;
  connected: boolean;
  connectError?: string;
  isTsnetMode?: boolean;
  onOpenConnect: () => void;
  openAddTrigger: number;
  consumeQuickAdd: () => void;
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
  "项目决策",
  "项目约定",
  "长期偏好",
  "技术方案",
  "个人偏好",
  "日程计划",
  "人际协作",
  "学习笔记",
  "其他事实",
];

// Scope changes remount the reader before a selected record or an in-flight
// source inspection from another desktop can appear under the new scope.
export const MemoriesPage: React.FC<MemoriesPageProps> = props => {
  const spaces = useMemo(() => readableSpaces(props.spaces), [props.spaces]);
  const scope = JSON.stringify(spaces.map(s => s.space_id).sort());
  const allowed = useMemo(() => new Set(spaces.map(s => s.space_id)), [scope]);
  return <MemoryReader key={JSON.stringify([props.cacheKey, props.revoked, scope])} {...props}
    spaces={spaces} allowed={allowed}/>;
};

const MemoryReader: React.FC<MemoriesPageProps & { allowed: ReadonlySet<string> }> = ({
  allowed,
  cacheKey = "",
  revoked = false,
  onDenied,
  onCheckSpaces,
  spaces,
  checkingSpaces,
  active,
  revision,
  connected,
  connectError,
  isTsnetMode = false,
  onOpenConnect,
  openAddTrigger,
  consumeQuickAdd,
  onRailActions,
  onRegisterBackHandler,
}) => {
  const refreshPulse = useRefreshPulse(680);
  const starfieldBackRef = useRef<(() => boolean) | null>(null);
  const [searching, setSearching] = useState(false);
  const [space, setSpace] = useState("all");
  const [tab, setTab] = useState<MemoryTab>("all");
  const [query, setQuery] = useState("");
  const [input, setInput] = useState("");
  const composing = useRef(false);
  const [imeActive,setImeActive] = useState(false);
  const [selection, choose] = useState<Pick<MemoryItem, "memory_id" | "space_id"> | null>(null);
  const setSelected = useCallback((m: MemoryItem | null) =>
    choose(m ? {memory_id: m.memory_id, space_id: m.space_id} : null), []);
  const [filterOpen,setFilterOpen] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 600px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 600px)");
    const changed = () => setWide(media.matches);
    changed();
    media.addEventListener("change",changed);
    return () => media.removeEventListener("change",changed);
  }, []);
  const [filter,setFilter] = useState<MemoryFilter>(() => {
    try { return {...defaultFilter,local:localStorage.getItem("edca_mobile_local_search")==="1"}; }
    catch { return defaultFilter; }
  });
  const {
    rows:allMemories, busy:loading, ready, progress, syncedAt, error, setError,
    epoch, sync, commit, deny, alive, incomplete,
  } = useMemorySync({cacheKey, active, connected, revoked, revision, allowed, onDenied, onCheckSpaces});
  const [writing, setWriting] = useState(false);
  const [remote, setRemote] = useState<{key:string; data:MemoryItem[]}|null>(null);
  const [searchError, setSearchError] = useState("");
  const searchNow = useRef<(() => void) | null>(null);
  const searchKey = JSON.stringify([space,tab,query.trim(),filter.tag,filter.scope]);
  const remoteKey = JSON.stringify([searchKey,epoch]);
  const retriedSearch = useRef<string | null>(null);
  const useRemote = allowed.size > 0 && active && ready && connected && !incomplete && !filter.local && !revoked && !imeActive && !!query.trim();

  useEffect(() => {
    setSearchError("");
    setRemote(null);
    setSearching(false);
    if (!useRemote) return;
    let live = true;
    let started = false;
    const controller = new AbortController();
    const run = async () => {
      if (!live || started || composing.current || document.hidden) return;
      started = true;
      setSearching(true);
      try {
        const res = await mobileApi.listMemories({ space, tab, q:query.trim() },controller.signal);
        if (!live || !alive.current || controller.signal.aborted) return;
        const data = readableMemories(res.memories, allowed);
        const kept = pruneObservedEdits(allMemories, data);
        if (kept !== allMemories) {
          // The same query may disagree with a lagging host repeatedly.
          // Remove known-stale rows immediately and retry at most once.
          commit(rows => rows === allMemories ? kept : pruneObservedEdits(rows, data), true);
          if (retriedSearch.current !== searchKey) {
            retriedSearch.current = searchKey;
            void sync(true);
          } else setError("电脑搜索结果与清单有变化，请重新同步");
          return;
        }
        retriedSearch.current = null;
        setRemote({key:remoteKey, data});
      } catch (e:any) {
        if (!live || !alive.current || controller.signal.aborted) return;
        if (isMemoryDenied(e)) deny();
        else setSearchError("电脑搜索暂不可用，已保留本机匹配");
      } finally {
        if (live) setSearching(false);
      }
    };
    const timer = window.setTimeout(() => void run(),320);
    searchNow.current = () => { window.clearTimeout(timer); void run(); };
    return () => {
      live = false;
      controller.abort();
      searchNow.current = null;
      window.clearTimeout(timer);
    };
  }, [useRemote, remoteKey, searchKey, query, space, tab, alive, deny, allowed,
      allMemories, commit, sync, setError]);

  const updateQuery = (value:string) => {
    setInput(value);
    if (!composing.current) setQuery(value);
    setSelected(null);
  };
  const composition = (value:string, active:boolean) => {
    composing.current=active;
    setImeActive(active);
    updateQuery(value);
  };
  const submitSearch = (event:React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
    event.preventDefault();
    searchNow.current?.();
    event.currentTarget.blur();
  };

  const remoteRows = useRemote && remote?.key === remoteKey ? remote.data : null;
  const { rows:items, semantic } = useMemo(() => memoryResults(
    allMemories, remoteRows, query, space, tab, filter
  ), [allMemories,remoteRows,query,space,tab,filter]);
  const resetFilters = () => {
    setFilter({...defaultFilter,local:filter.local});
    setTab("all");
    updateQuery("");
  };
  const hasFocus = !!filter.tag || filter.scope !== "all";
  const focusText = [filter.tag && "#" + filter.tag, filter.scope !== "all" && scopeNames[filter.scope]].filter(Boolean).join(" · ");
  const applyFilter = (next:MemoryFilter) => {
    setFilter(next);
    setSelected(null);
    setFilterOpen(false);
    try { localStorage.setItem("edca_mobile_local_search", next.local ? "1" : "0"); } catch {}
  };
  const changeSpace = (next:string) => {
    setSpace(next);
    setSelected(null);
    setFilter(prev => ({...prev,tag:""}));
  };
  const filterButton = <button type="button" aria-label="筛选记忆" title="筛选记忆" aria-haspopup="dialog"
    className={"mf-trigger"+(hasFocus || filter.local || filter.fold ? " is-set" : "")}
    onClick={() => setFilterOpen(true)}><SlidersHorizontal size={17}/></button>;
  const focusStrip = (hasFocus || filter.local || filter.fold) ? <div className="mf-applied">
    {hasFocus && <button title={focusText} onClick={() => {setFilter({...filter,scope:"all",tag:""});setSelected(null);}}>
      <span>{focusText}</span><X size={13}/></button>}
    {filter.local && <button onClick={() => setFilterOpen(true)}><LockKeyhole size={12}/>本机搜索</button>}
    {filter.fold && <button onClick={() => setFilterOpen(true)}>同文折叠</button>}
  </div> : null;
  const status = progress ? "同步 " + progress : loading || !ready ? "正在同步"
    : !connected ? "离线缓存"
    : searching ? "电脑检索中"
    : query.trim() ? (semantic.size ? "含 " + semantic.size + " 条语义补充" : "本机匹配")
    : syncedAt ? "已核对 " + new Date(syncedAt).toTimeString().slice(0,5) : "尚未同步";
  const notice = error || searchError;
  const disabled = !allowed.size || !connected || revoked || writing || !ready || loading;

  // Derive the detail synchronously. A removed or changed manifest row must
  // never survive for a frame in a separate copy of the selected item.
  const selected = useMemo(() => selection ? items.find(m => m.memory_id === selection.memory_id &&
    m.space_id === selection.space_id) || null : null, [selection, items]);
  const fused = !!selected && isFusion(selected);
  const canDelete = !!selected && canDeleteMemory(selected);
  const deleteCheck = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (selection && !selected) setSelected(null);
    return () => deleteCheck.current?.abort();
  }, [selection, selected, connected, active, setSelected]);

  const staleFusion = (m: MemoryItem) => {
    if (!alive.current) return;
    commit(rows => rows.filter(row => row.memory_id !== m.memory_id ||
      row.space_id !== m.space_id || row.revision !== m.revision), true);
    setSelected(null);
    setError("这条融合摘要已变化或不可用，请刷新记忆库后核对");
  };
  const fusionDetail = fused && selected && active && !revoked ?
    <FusionSources key={JSON.stringify([selected.space_id, selected.memory_id, selected.revision, connected, epoch])}
      item={selected} cached={allMemories} online={connected} onDenied={deny} onStale={staleFusion}/> : null;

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

  const openAdd = () => {
    if (disabled) return;
    const chosen = space !== "all" ? space : spaces.find(s => s.space_id === "personal")?.space_id || spaces[0]?.space_id;
    if (!newSummary && !newText && !newKeywords) setNewSpace(chosen || "");
    if (!newSummary && !newText) setNewCategory(filter.scope === "decision" ? "项目决策" : "项目进展");
    setShowAdd(true);
  };

  useEffect(() => {
    if (openAddTrigger && active && ready && !disabled) {
      consumeQuickAdd();
      openAdd();
    }
  }, [openAddTrigger,active,ready,disabled,consumeQuickAdd]);

  const handleFailure = (e:any, fallback:string) => {
    if (!alive.current) return;
    if (isMemoryDenied(e)) { deny(); return; }
    setError(e?.message || fallback);
  };

  const handleTogglePin = async (m:MemoryItem) => {
    if (disabled || saving) return;
    setWriting(true);
    try {
      const result = await mobileApi.pinMemory(m.memory_id, !m.pinned);
      if (!alive.current) return;
      const updated = readableMemories([result.memory], allowed)[0];
      if (updated?.memory_id !== m.memory_id || updated.space_id !== m.space_id || !!updated.pinned === !!m.pinned)
        throw Error("置顶状态未更新，请刷新核对");
      commit(rows => rows.map(x => x.memory_id === m.memory_id ? updated : x));
    } catch (e) { handleFailure(e, "更新置顶状态失败"); }
    finally { if (alive.current) setWriting(false); }
  };

  const handleDelete = async (m:MemoryItem) => {
    if (disabled || saving || !canDeleteMemory(m) || !allowed.has(m.space_id)) return;
    const message = isFusion(m) ? "仅删除这条融合摘要？电脑上的原始记录会保留。"
      : "只删除电脑端的这条记忆，保留来源消息。确定删除吗？";
    if (!window.confirm(message + "\n" + m.summary.slice(0,64))) return;
    setWriting(true);
    const check = deleteCheck.current = new AbortController();
    try {
      if (isFusion(m)) {
        // A cached modern record can outlive a downgrade of its host.
        // Reconfirm the same authorized summary before deleting it.
        await onlineFusionSources(mobileApi, m, check.signal);
        if (check.signal.aborted || !alive.current) return;
      }
      const result = await mobileApi.deleteMemory(m.memory_id);
      if (!alive.current) return;
      if (result.deleted !== true && result.ok !== true) throw Error("电脑未确认删除，请刷新核对");
      commit(rows => withoutMemory(rows, m), true);
      setSelected(null);
      void sync(true);
    } catch (e) {
      if (e instanceof StaleFusion) staleFusion(m);
      else if (!check.signal.aborted) handleFailure(e,"删除失败");
    }
    finally { if (alive.current) setWriting(false); }
  };

  const handleCreate = async () => {
    const body = newText.trim() || newSummary.trim();
    if (!body || disabled || saving || !spaces.some(s => s.space_id === newSpace)) return;
    setSaving(true);
    try {
      const result = await mobileApi.createMemory({
        space_id:newSpace, summary:newSummary.trim() || body.slice(0,100), text:body,
        kind:newCategory === "项目决策" || newCategory === "项目约定" ? "decision" : "fact",
        category:newCategory, keywords:[...new Set(newKeywords.split(/[,，\s]+/).filter(Boolean))],
        pinned:newPinned,
      });
      if (!alive.current) return;
      const created = readableMemories([result.memory], allowed)[0];
      if (!created || created.space_id !== newSpace) throw Error("请刷新核对保存结果");
      commit(rows => [created,...rows.filter(m => m.memory_id !== created.memory_id)]);
      if (space !== "all") setSpace(newSpace);
      resetFilters();
      setSelected(created);
      setShowAdd(false);
      setNewSummary("");
      setNewText("");
      setNewKeywords("");
      setNewPinned(false);
    } catch (e) { handleFailure(e,"保存记忆失败"); }
    finally { if (alive.current) setSaving(false); }
  };

  const railHandlersRef = useRef({
    openAdd,
    toggleView: () => switchViewMode(viewMode === "starfield" ? "list" : "starfield"),
    refresh: () => {
      refreshPulse.trigger();
      void sync(true);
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
    openAdd,
    toggleView: () => switchViewMode(viewMode === "starfield" ? "list" : "starfield"),
    refresh: () => {
      refreshPulse.trigger();
      void sync(true);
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
    if (revoked || !allowed.size) { onRailActions([]); return; }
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
          disabled,
          onClick: () => railHandlersRef.current.togglePin(),
        },
        ...(canDelete ? [{
          id: "mem-del",
          label: "删除",
          title: fused ? "仅删除融合摘要" : "删除此记忆",
          icon: <Trash2 size={15} />,
          tone: "danger" as const,
          disabled,
          onClick: () => railHandlersRef.current.deleteSelected(),
        }] : []),
        {
          id: "mem-add-detail",
          label: "记一条",
          title: "记录新记忆",
          icon: <Plus size={16} />,
          tone: "primary",
          disabled,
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
        disabled,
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
        disabled: disabled || loading,
        onClick: () => railHandlersRef.current.refresh(),
      },
    ]);
  }, [onRailActions, connected, viewMode, selectedId, selectedPinned, loading, isRefreshSpinning, disabled, canDelete, fused, revoked, allowed]);

  if (connected && !revoked && !allowed.size) {
    if (checkingSpaces) return <div className="empty" role="status">正在核对空间授权…</div>;
    return <div className="empty" role="status">
      <strong>当前没有可访问的记忆空间</strong>
      <p>请在电脑上核对空间授权，再重新同步。</p>
      <button className="btn btn-primary" disabled={loading || !ready} onClick={() => void sync(true)}>
        重新同步
      </button>
    </div>;
  }

  const hasOfflineCache = !revoked && allMemories.length > 0;
  if (revoked || (!connected && !hasOfflineCache)) {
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
          {revoked ? "记忆访问已暂停" : !ready ? "正在读取手机缓存" : isTsnetMode ? (connectError ? "电脑连接未就绪" : "尚未获得记忆库访问授权") : "尚未连接电脑端 EDCA"}
        </div>
        <div style={{ color: "var(--ink-secondary)", maxWidth: 340, lineHeight: 1.6 }}>
          {revoked ? "请在电脑端核对记忆库授权后重新连接。" : connectError ||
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
    <div className={`split-layout mf-layout ${onRailActions ? "mf-with-rail" : ""} ${selected ? "has-selection" : ""}`}>
      {filterOpen && active && <MemoryFilterSheet memories={allMemories} space={space} value={filter}
        close={() => setFilterOpen(false)} apply={applyFilter}/>}
      {viewMode === "starfield" ? (
        <MobileMemoryStarfield
          items={items}
          selected={selected}
          fusionDetail={fusionDetail}
          active={active}
          loading={loading || searching}
          connected={connected}
          error={notice}
          query={input}
          committedQuery={query}
          onComposition={composition}
          onSubmit={submitSearch}
          filterButton={filterButton}
          focusStrip={focusStrip}
          focused={hasFocus}
          disabled={disabled}
          searchStatus={status}
          space={space}
          spaces={spaces}
          tab={tab}
          onQuery={updateQuery}
          onSpace={changeSpace}
          onAll={resetFilters}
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
          <div className="mf-title"><h1>记忆库</h1><b>{items.length}</b><span role="status">{status}</span></div>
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
              disabled={disabled} onClick={openAdd}
            >
              <Plus size={14} /> 记一条
            </button>
          </div>
          <div className="mf-searchline">
            <div className="m-mem-search">
              <Search size={16} />
              <input className="field-input" aria-label="搜索记忆" enterKeyHint="search" inputMode="search"
                placeholder={filter.local || !connected ? "本机搜索" : "搜索记忆"}
                value={input} onChange={e => updateQuery(e.currentTarget.value)}
                onCompositionStart={e => composition(e.currentTarget.value,true)}
                onCompositionEnd={e => composition(e.currentTarget.value,false)}
                onKeyDown={submitSearch}/>
              {!!input && <button aria-label="清空搜索" onClick={() => composition("",false)}><X size={15}/></button>}
            </div>
            {filterButton}
            <button className="btn btn-ghost btn-icon outer-rail-moved" disabled={disabled || loading}
              onClick={() => railHandlersRef.current.refresh()} title="完整刷新" aria-label="完整刷新">
              <RefreshCw size={15} className={isRefreshSpinning ? "spin" : ""} />
            </button>
          </div>
          <div className="m-mem-filters">
            <SelectField
              className="field-select"
              value={space}
              onChange={changeSpace}
              ariaLabel="记忆空间"
              title="选择记忆空间"
              options={[
                { value: "all", label: "全部空间" },
                ...spaces.map((s) => ({ value: s.space_id, label: s.name })),
              ]}
            />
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
                  onClick={() => {setTab(k);setSelected(null);}}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          {focusStrip}
          {notice && <div className="m-mem-error" role="status">{notice}</div>}
        </div>
        <MemoryList items={items} selected={selectedId} choose={setSelected} query={query}
          fold={filter.fold} spaces={spaces} semantic={semantic} active={active}
          busy={busyLoading || !ready} resetKey={JSON.stringify([space,tab,query,filter])}
          reset={() => {changeSpace("all");resetFilters();}}/>
      </div>

      {/* Center/Right detail pane */}
      <div className="pane-center">
        {!selected ? (
          wide && <MemoryOverview items={allMemories} space={space}
            name={space==="all" ? "全部空间" : spaces.find(s => s.space_id === space)?.name || "当前空间"}
            focus={(scope,tag,pin) => {
              updateQuery("");
              setTab(pin ? "pinned" : "all");
              setFilter({...filter,scope,tag});
            }}/>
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
              {wide && <button className="btn btn-ghost btn-sm mf-return" onClick={() => setSelected(null)}>
                <ArrowLeft size={14}/>概览</button>}
              <button className={`btn btn-sm outer-rail-moved ${selected.pinned ? "btn-primary" : "btn-ghost"}`} disabled={disabled} onClick={() => void handleTogglePin(selected)}>
                <Pin size={14} />
                {selected.pinned ? "已置顶" : "置顶"}
              </button>
              {canDelete && <button className="btn btn-danger btn-sm btn-icon outer-rail-moved"
                aria-label={fused ? "仅删除融合摘要" : "删除记忆"} disabled={disabled} onClick={() => void handleDelete(selected)}>
                <Trash2 size={14} />
              </button>}
            </div>

            <div className="scroll-y m-mem-detail" key={selected.memory_id}>
              {pending(selected) && <div className="mf-caution">待确认 · 核对原文前，暂不作为已确认的约定。</div>}
              <div className="m-mem-chips">
                {selected.category && <span className="badge badge-accent">{selected.category}</span>}
                {!fused && selected.kind && <span className="badge">{KIND_LABELS[selected.kind] || selected.kind}</span>}
                <span className="badge">{spaces.find(s => s.space_id === selected.space_id)?.name || selected.space_id}</span>
                {confirmed(selected) && <span className="badge badge-accent">已确认</span>}
                {!fused && selected.source_agent && <span className="badge">来源 · {selected.source_agent === "manual" ? "手动记录" : selected.source_agent}</span>}
                {recordedTime(selected) && <span className="badge">记录于 {localStamp(recordedTime(selected))}</span>}
                {selected.effective_at && selected.effective_at !== recordedTime(selected) && <span className="badge">生效于 {localStamp(selected.effective_at)}</span>}
              </div>

              {fused ? fusionDetail : <div className="memory-detail-text m-mem-summary">{selected.summary}</div>}

              {!fused && selected.verbatim_quote && selected.verbatim_quote !== selected.summary && (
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
      {showAdd && active && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal-card" role="dialog" aria-label="新增记忆" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>新增记忆</span>
              <button className="btn btn-ghost btn-icon" aria-label="关闭" onClick={() => setShowAdd(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {(!connected || error) && <div className="m-mem-error">{!connected ? "连接恢复后可保存" : error}</div>}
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
                <div className="field">
                  <span className="label">空间</span>
                  <SelectField
                    className="field-select"
                    value={newSpace}
                    onChange={(v) => setNewSpace(v)}
                    title="选择空间"
                    options={spaces.map((s) => ({ value: s.space_id, label: s.name }))}
                  />
                </div>
                <div className="field">
                  <span className="label">分类</span>
                  <SelectField
                    className="field-select"
                    value={newCategory}
                    onChange={(v) => setNewCategory(v)}
                    title="选择分类"
                    options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                  />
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
              <label className="m-mem-check">
                <input type="checkbox" checked={newPinned} onChange={(e) => setNewPinned(e.target.checked)} />
                置顶此记忆
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowAdd(false)}>
                取消
              </button>
              <button className="btn btn-primary" disabled={disabled || saving || !spaces.some(s => s.space_id === newSpace) || !(newText.trim() || newSummary.trim())} onClick={() => void handleCreate()}>
                {saving ? "保存中..." : "保存到电脑端"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
