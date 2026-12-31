import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, CircleHelp, Pin, Search } from "lucide-react";
import type { MemoryItem } from "../api/mobileClient";
import { pending, readGroups } from "../api/memorySearch";
import { recordedTime } from "../api/memorySync";
import { getClusterKey, getKindLabel } from "./constellation";

const ROW = 132;
const EXTRA = 4;
type Props = {
  items: MemoryItem[];
  selected?: string;
  choose: (item: MemoryItem) => void;
  busy: boolean;
  fold: boolean;
  semantic: Set<string>;
  spaces: Array<{space_id:string; name:string}>;
  resetKey: string;
  query: string;
  reset: () => void;
  active: boolean;
};

function date(m: MemoryItem) {
  const text = recordedTime(m);
  if (!text) return "";
  const d = new Date(text);
  if (!Number.isFinite(+d)) return text.slice(0,10);
  const pad = (n: number) => String(n).padStart(2,"0");
  const time = pad(d.getHours()) + ":" + pad(d.getMinutes());
  if (d.toDateString() === new Date().toDateString()) return "今天 " + time;
  return (d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + "/" : "") + (d.getMonth()+1) + "/" + d.getDate();
}

// Keep the hit in view even if it appears far into a long transcript.
function excerpt(m:MemoryItem, query:string) {
  const text=m.verbatim_quote || "";
  if (!text || !m.summary || text === m.summary) return null;
  const lower=query ? text.toLowerCase() : "";
  const match=query.toLowerCase().trim().split(/\s+/).find(t => t && lower.includes(t));
  if (!match && (m.summary.length > 18 || text.startsWith(m.summary))) return null;
  if (!match) return <span className="mf-preview">{text.slice(0,90)}</span>;
  const i=lower.indexOf(match);
  const start=Math.max(0,i-3);
  return <span className="mf-preview">{start>0 && "…"}{text.slice(start,i)}<mark>{text.slice(i,i+match.length)}</mark>
    {text.slice(i+match.length,i+match.length+80)}</span>;
}

export function MemoryList({items,selected,choose,busy,fold,semantic,spaces,resetKey,reset,active,query}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [windowRange, setWindowRange] = useState({first:0,last:12});
  const [cursor,setCursor] = useState(0);
  const groupRows = useMemo(() => readGroups(items,fold), [items,fold]);
  const rows = useMemo(() => groupRows.flatMap(({first,rest}) => {
    const head = { item:first, copies:rest.length, child:false };
    return !rest.length || !opened.has(first.memory_id) ? [head]
      : [head,...rest.map(item => ({ item, copies:0, child:true }))];
  }), [groupRows,opened]);
  const names = useMemo(() => new Map(spaces.map(s => [s.space_id,s.name])), [spaces]);
  const measure = useCallback(() => {
    const el = container.current;
    if (!el || !el.clientHeight) return;
    const first = Math.max(0, Math.floor(el.scrollTop/ROW) - EXTRA);
    const last = Math.ceil((el.scrollTop+el.clientHeight)/ROW)+EXTRA;
    setWindowRange(prev => first === prev.first && last === prev.last ? prev : {first,last});
  }, []);

  useLayoutEffect(() => {
    if (container.current) container.current.scrollTop = 0;
    setOpened(new Set());
    setCursor(0);
    measure();
  }, [resetKey,measure]);

  useLayoutEffect(() => {
    if (!active || !container.current) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [active,measure,rows.length]);

  const jump = (index: number) => {
    const el = container.current;
    if (!el || !rows.length) return;
    const target = Math.min(Math.max(0,index),rows.length-1);
    const y = target*ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y+ROW+12 > el.scrollTop+el.clientHeight) el.scrollTop = y+ROW+12-el.clientHeight;
    setCursor(target);
    measure();
    requestAnimationFrame(() => container.current?.querySelector<HTMLButtonElement>('[data-row="'+target+'"]')?.focus({preventScroll:true}));
  };
  const first = Math.min(windowRange.first,Math.max(0,rows.length-1));
  const last = Math.min(windowRange.last,rows.length);
  return <div ref={container} className="scroll-y m-mem-list mf-viewport" onScroll={measure} aria-label="记忆列表">
    {!rows.length && (busy ? <div className="mf-wait" role="status">正在读取记忆…</div> :
      <div className="empty"><div className="empty-icon"><Search size={22}/></div>
        <div className="empty-title">没有匹配的记忆</div>
        <button className="btn btn-ghost" onClick={reset}>清除筛选</button></div>)}
    {!!rows.length && <div className="mf-spacer" role="list" style={{height:rows.length*ROW}}>
      {rows.slice(first,last).map(({item:m,copies,child},offset) => {
        const i=offset+first, id=m.memory_id;
        const isPending=pending(m);
        const isOpen=opened.has(id);
        const preview=excerpt(m,query);
        const labels = [...new Set([...(m.keywords || []), ...(m.entities || [])])].slice(0,3);
        return <div key={id} role="listitem" aria-setsize={rows.length} aria-posinset={i+1}
            className={"mf-row"+(child?" mf-child":"")} style={{top:i*ROW}}>
          <button className={"memory-card-item m-mem-card mf-card"+(selected===id?" active":"")} data-row={i}
            aria-current={selected===id?"true":undefined}
            tabIndex={i===Math.min(last-1,Math.max(first,cursor)) ? 0 : -1}
            onFocus={() => setCursor(i)} onClick={() => choose(m)}
            onKeyDown={e => {
              if (!["ArrowDown","ArrowUp","Home","End"].includes(e.key)) return;
              e.preventDefault();
              jump(e.key==="Home"?0:e.key==="End"?rows.length-1:i+(e.key==="ArrowDown"?1:-1));
            }}>
            <span className="m-mem-card-head">
              {m.pinned && <Pin size={13} aria-label="已置顶" color="var(--accent)"/>}
              <span className="mf-kind" data-kind={getClusterKey(m)}>{getKindLabel(m)}</span>
              {isPending && <span className="mf-pending"><CircleHelp size={12}/>待确认</span>}
              {!isPending && semantic.has(id) && <span className="mf-semantic">语义</span>}
              <time className="m-mem-card-date" dateTime={recordedTime(m)}>{date(m)}</time>
            </span>
            <span className={"memory-card-summary"+(preview?" mf-brief":"")}>{m.summary || m.verbatim_quote || "无摘要"}</span>
            {preview}
            <span className={"m-mem-card-kw"+(copies?" has-copies":"")}>
              {spaces.length>1 && <span>{names.get(m.space_id)||"其他空间"}</span>}
              {labels.map(tag=><span key={tag}>#{tag}</span>)}
              {!labels.length && spaces.length<=1 && <span>{names.get(m.space_id)||"记忆"}</span>}
            </span>
          </button>
          {copies>0 && <button className="mf-copies" aria-expanded={isOpen}
              onClick={() => setOpened(prev => {
                const next=new Set(prev);
                if (isOpen) next.delete(id); else next.add(id);
                return next;
              })}>同文 {copies+1}<ChevronDown size={13}/></button>}
        </div>;
      })}
    </div>}
  </div>;
}
