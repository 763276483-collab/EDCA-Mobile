import React, { useEffect, useMemo, useState } from "react";
import { Activity, ChevronDown, ChevronRight, Clock3, Layers3, List, Pin, RefreshCw, Search, Trash2, X } from "lucide-react";
import { pending, confirmed } from "../api/memorySearch";
import { canDeleteMemory, isFusion } from "../api/memoryFusion";
import type { MemoryItem } from "../api/mobileClient";
import { getClusterKey, getKindLabel, keys, KindFilter, kinds, makeSky } from "./constellation";
import { StarMap } from "./StarMap";
import { AppearanceContext } from "../appearance";
import { SelectField } from "./SelectField";
import "../styles/starfield.css";

interface MobileMemoryStarfieldProps {
  items: MemoryItem[];
  selected: MemoryItem | null;
  fusionDetail: React.ReactNode;
  active: boolean;
  loading: boolean;
  connected: boolean;
  error: string;
  space: string;
  spaces: Array<{ space_id: string; name: string }>;
  query: string;
  committedQuery: string;
  onComposition: (text:string, active:boolean) => void;
  onSubmit: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  filterButton: React.ReactNode;
  focusStrip: React.ReactNode;
  focused: boolean;
  disabled: boolean;
  searchStatus: string;
  tab: "all" | "pinned" | "fused";
  onQuery: (text: string) => void;
  onSpace: (space: string) => void;
  onAll: () => void;
  onSelect: (item: MemoryItem | null) => void;
  onSwitchToList: () => void;
  onRefresh: () => void;
  onTogglePin: (item: MemoryItem) => void;
  onDelete: (item: MemoryItem) => void;
  backHandlerRef?: React.MutableRefObject<(() => boolean) | null>;
}

const names = { decision_fact: "事实", experience: "经历", preference: "偏好", plan: "计划", fused: "融合" };
function stamp(m: MemoryItem) { return m.recorded_at || m.created_at || m.updated_at || ""; }
function displayTime(m: MemoryItem) {
  const d = new Date(stamp(m));
  if (isNaN(d.getTime())) return "";
  return (d.toDateString() === new Date().toDateString() ? "今天" : (d.getMonth() + 1) + "/" + d.getDate())
    + " " + d.toTimeString().slice(0, 5);
}

function Trend({ items }: { items: MemoryItem[] }) {
  const days = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of items) {
      const day = new Date(stamp(item)).toDateString();
      totals.set(day, (totals.get(day) || 0) + 1);
    }
    return Array.from({ length: 14 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() + i - 13);
      return { date: (d.getMonth() + 1) + "/" + d.getDate(), count: totals.get(d.toDateString()) || 0 };
    });
  }, [items]);
  const [day, setDay] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(d => d.count));
  return <div className="ms-trend">
    <div><span>{day == null ? "近 14 天" : days[day].date}</span>
      <strong>{day == null ? days.reduce((a, d) => a + d.count, 0) : days[day].count}</strong> 条记忆</div>
    <div className="ms-bars">
      {days.map((d,i) => <button key={d.date} aria-label={d.date + " " + d.count + " 条"} aria-pressed={i === day}
        onClick={() => setDay(day === i ? null : i)}>
        <i style={{ height: d.count ? Math.max(4, d.count / max * 100) + "%" : "2px", opacity: d.count ? 1 : .22 }} />
      </button>)}
    </div>
    <div><span>{days[0].date}</span><span>今天</span></div>
  </div>;
}

export function MobileMemoryStarfield({
  items, selected, fusionDetail, active, loading, connected, error, space, spaces, query, tab,
  committedQuery, onComposition, onSubmit, filterButton, focusStrip, focused, disabled, searchStatus,
  onQuery, onSpace, onAll, onSelect, onSwitchToList, onRefresh, onTogglePin, onDelete, backHandlerRef,
}: MobileMemoryStarfieldProps) {
  const [filter, setFilter] = useState<KindFilter>("all");
  const [immersive, setImmersive] = useState(false);
  const [trend, setTrend] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const theme = React.useContext(AppearanceContext);

  useEffect(() => {
    if (!backHandlerRef) return;
    backHandlerRef.current = () => {
      if (expanded) {
        setExpanded(false);
        return true;
      }
      if (immersive) {
        setImmersive(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandlerRef.current = null;
    };
  }, [backHandlerRef, expanded, immersive]);
  const graph = useMemo(() => makeSky(items), [items]);
  const results = useMemo(() => {
    const subset = items.filter(item => filter === "all" || getClusterKey(item) === filter);
    return committedQuery.trim() ? subset : subset.sort((a, b) => stamp(b).localeCompare(stamp(a)));
  }, [items, filter, committedQuery]);
  const visible = useMemo(() => new Set(results.map(m => m.memory_id)), [results]);
  const counts = useMemo(() => {
    const map = new Map(keys.map(k => [k, 0]));
    for (const n of graph.stars) map.set(n.kind, map.get(n.kind)! + 1);
    return map;
  }, [graph]);
  const filtered = focused || !!committedQuery.trim() || filter !== "all" || tab !== "all";
  const clear = () => { setFilter("all"); onAll(); onSelect(null); };
  const pick = (m: MemoryItem | null) => {
    if (m) setImmersive(false);
    setExpanded(false);
    onSelect(m);
  };
  useEffect(() => {
    if (selected) setImmersive(false);
    setExpanded(!!selected && isFusion(selected) && window.matchMedia("(max-width: 779px)").matches);
  }, [selected?.memory_id]);
  const neighbors = useMemo(() => !selected ? [] : (graph.links.get(selected.memory_id) || [])
    .map(e => graph.byId.get(e.target === selected.memory_id ? e.source : e.target))
    .filter(n => !!n).slice(0, 6), [graph, selected]);

  return <section className={"ms-universe" + (immersive ? " ms-full" : "") + (expanded && selected ? " ms-expanded" : "")}>
    <header className="ms-heading">
      <div><h1>记忆星空</h1>
        <span aria-live="polite">{filtered ? results.length + " 条匹配" : items.length + " 条记忆"}
          <i />{!connected ? "离线缓存" : loading || committedQuery ? searchStatus : graph.overview.length + " 条连线"}</span>
      </div>
      <button className="ms-refresh outer-rail-moved" aria-label="刷新" onClick={onRefresh} disabled={!connected || loading}>
        <RefreshCw className={loading ? "spin" : ""} />
      </button>
      <button className="ms-list outer-rail-moved" onClick={onSwitchToList}><List />列表</button>
    </header>
    <div className="ms-tools">
      <label className="ms-search"><Search />
        <input type="text" inputMode="search" enterKeyHint="search" aria-label="搜索记忆" value={query}
          onChange={e => { onQuery(e.target.value); pick(null); setTrend(false); }}
          placeholder="搜索记忆" onKeyDown={onSubmit}
          onCompositionStart={e => onComposition(e.currentTarget.value,true)}
          onCompositionEnd={e => onComposition(e.currentTarget.value,false)} />
        {query && <button aria-label="清空搜索" onClick={() => { onComposition("",false); pick(null); }}><X /></button>}
      </label>
      <SelectField
        className="ms-space"
        value={space}
        ariaLabel="记忆空间"
        title="选择记忆空间"
        leadingIcon={<Layers3 size={15} />}
        onChange={(v) => { onSpace(v); pick(null); setFilter("all"); }}
        options={[
          { value: "all", label: "全部空间" },
          ...spaces.map((s) => ({ value: s.space_id, label: s.name })),
        ]}
      />
      {filterButton}
    </div>
    {focusStrip}
    {error && <div className="ms-error" role="alert">{error}</div>}
    <div className="ms-workspace">
      <div className="ms-stage">
        <div className="ms-types" role="group" aria-label="星群筛选">
          {keys.map(k => <button key={k} style={{ "--tone": kinds[k][theme] } as React.CSSProperties}
            aria-pressed={filter === k} onClick={() => { pick(null); setTrend(false); setFilter(filter === k ? "all" : k); }}>
            <i />{names[k]}<b>{counts.get(k)}</b>
          </button>)}
        </div>
        <StarMap key={space} sky={graph} visible={visible} active={active} selected={selected?.memory_id}
          immersive={immersive} onImmersive={() => { pick(null); setImmersive(!immersive); }} onSelect={pick} />
        {tab !== "all" && results.length > 0 &&
          <button className="ms-reset-tab" onClick={clear}>{tab === "pinned" ? "仅置顶" : "仅融合"}<X /></button>}
        {!results.length && <div className="ms-blank">
          <span>{loading ? "正在读取记忆…" : filtered ? "没有匹配的记忆" : "这个空间还没有记忆"}</span>
          {filtered && <button onClick={clear}>清空筛选</button>}
        </div>}
      </div>

      <aside className="ms-panel" aria-label={selected ? "记忆详情" : "浏览记忆"}>
        {selected ? <>
          <header className="ms-detail-head">
            <button className="ms-detail-size" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              记忆详情<ChevronDown />
            </button>
            <button className="outer-rail-moved" aria-label={selected.pinned ? "取消置顶" : "置顶"} disabled={disabled}
              aria-pressed={!!selected.pinned} onClick={() => onTogglePin(selected)}><Pin /></button>
            {canDeleteMemory(selected) && <button className="outer-rail-moved"
              aria-label={isFusion(selected) ? "仅删除融合摘要" : "删除记忆"} disabled={disabled}
              onClick={() => onDelete(selected)}><Trash2 /></button>}
            <button className="outer-rail-moved" aria-label="关闭详情" onClick={() => pick(null)}><X /></button>
          </header>
          <article className="ms-details" key={selected.memory_id}>
            <div><span style={{ color: kinds[getClusterKey(selected)][theme] }}>
              {isFusion(selected) ? spaces.find(s => s.space_id === selected.space_id)?.name || selected.space_id
                : getKindLabel(selected)}</span>
              <time>{displayTime(selected)}</time></div>
            {!isFusion(selected) && <div className="mf-source">{spaces.find(s => s.space_id === selected.space_id)?.name || selected.space_id}
              {selected.source_agent && <span> · {selected.source_agent === "manual" ? "手动记录" : selected.source_agent}</span>}
              {confirmed(selected) && <span> · 已确认</span>}</div>}
            {pending(selected) && <div className="mf-caution">待确认 · 请先核对原文</div>}
            {isFusion(selected) ? fusionDetail : <h3>{selected.summary}</h3>}
            {!isFusion(selected) && selected.verbatim_quote && selected.verbatim_quote !== selected.summary && <blockquote>{selected.verbatim_quote}</blockquote>}
            {!!selected.keywords?.length && <p>{selected.keywords.map(tag => "#" + tag).join("  ")}</p>}
            {!!neighbors.length && !isFusion(selected) && <h4>关联记忆</h4>}
            {!isFusion(selected) && neighbors.map(n => n && <button key={n.id} onClick={() => pick(n.item)}>{n.item.summary}<ChevronRight /></button>)}
          </article>
        </> : <>
          <header className="ms-panel-head">
            <button aria-pressed={!trend} onClick={() => setTrend(false)}><Clock3 />{filtered ? "匹配记忆" : "最近记忆"}</button>
            <button aria-pressed={trend} onClick={() => setTrend(true)}><Activity />记录趋势</button>
            {filtered ? <button onClick={clear}>清除筛选<X /></button> :
              <button onClick={onSwitchToList}>全部<ChevronRight /></button>}
          </header>
          {trend ? <Trend items={results} /> :
            <div className="ms-recent" key={committedQuery + tab + filter + space}>
              {results.slice(0, 30).map(m => <button key={m.memory_id} onClick={() => pick(m)}
                style={{ "--tone": kinds[getClusterKey(m)][theme] } as React.CSSProperties}>
                <span><i />{getKindLabel(m)}{pending(m) && <b className="mf-pending">待确认</b>}{m.pinned && <Pin />}<time>{displayTime(m)}</time></span>
                <p>{m.summary || m.verbatim_quote}</p>
              </button>)}
              {!results.length && <span>{loading ? "加载中…" : "暂无内容"}</span>}
            </div>}
        </>}
      </aside>
    </div>
  </section>;
}
