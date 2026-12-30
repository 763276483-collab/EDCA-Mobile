import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CheckCheck, CircleHelp, Files, Hash, Layers3, LockKeyhole, Search, X } from "lucide-react";
import type { MemoryItem } from "../api/mobileClient";
import { defaultFilter, matchesScope, normalize, scopeNames, tagOptions, type MemoryFilter, type MemoryScope } from "../api/memorySearch";

interface Props {
  memories: MemoryItem[];
  space: string;
  value: MemoryFilter;
  close: () => void;
  apply: (filter: MemoryFilter) => void;
}

const choices = [
  ["all", Layers3], ["decision", Files], ["confirmed", CheckCheck], ["pending", CircleHelp],
] as const;

export function MemoryFilterSheet({ memories, space, value, close, apply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [search, setSearch] = useState("");
  const tags = useMemo(() => tagOptions(memories, space), [memories, space]);
  const counts = useMemo(() => {
    const result = {} as Record<MemoryScope,number>;
    for (const [scope] of choices) {
      result[scope] = memories.filter(m => matchesScope(m,space,"all",{...defaultFilter,scope,tag:draft.tag})).length;
    }
    return result;
  }, [memories, space, draft.tag]);
  const q = normalize(search);
  const options = tags.filter(t => normalize(t.label).includes(q)).slice(0, q ? 30 : 12);

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); };
  }, []);

  return createPortal(<dialog ref={dialog} className="mc-sheet mf-sheet" aria-label="筛选记忆"
    onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === dialog.current) close(); }}>
    <section>
      <header><strong>筛选记忆</strong><button aria-label="关闭筛选" onClick={close}><X size={19}/></button></header>
      <div className="mf-body">
        <h3>记忆类型 <small>当前空间</small></h3>
        <div className="mf-choices">
          {choices.map(([scope,Icon]) =>
            <button key={scope} aria-pressed={draft.scope === scope}
              onClick={() => setDraft({...draft,scope})}><Icon size={16}/>{scopeNames[scope]}<b>{counts[scope]}</b></button>)}
        </div>
        <h3>聚焦标签 <small>精确匹配关键词或实体</small></h3>
        <label className="mf-find"><Search size={16}/><input value={search} aria-label="查找标签" placeholder="查找项目、设备或主题"
          onChange={e => setSearch(e.currentTarget.value)}/></label>
        <div className="mf-tags">
          <button aria-pressed={!draft.tag} onClick={() => setDraft({...draft,tag:""})}>不限</button>
          {draft.tag && !options.some(t => t.label === draft.tag) &&
            <button aria-pressed={true} onClick={() => setDraft({...draft,tag:""})}>{draft.tag}<X size={13}/></button>}
          {options.map(t => <button key={t.label} aria-pressed={draft.tag === t.label} title={t.label}
            onClick={() => setDraft({...draft,tag: draft.tag === t.label ? "" : t.label})}>
            <Hash size={12}/><span>{t.label}</span><b>{t.count}</b></button>)}
          {!options.length && <span>{q ? "没有匹配的标签" : "这个空间还没有标签"}</span>}
        </div>
        <div className="mf-toggles">
          <button role="switch" aria-checked={draft.local} onClick={() => setDraft({...draft,local:!draft.local})}>
            <LockKeyhole size={17}/><span>仅在本机搜索<small>搜索词不发往电脑，记忆照常同步</small></span><i/></button>
          <button role="switch" aria-checked={draft.fold} onClick={() => setDraft({...draft,fold:!draft.fold})}>
            <Files size={17}/><span>列表折叠相同内容<small>可单独展开，所有原始记录均保留</small></span><i/></button>
        </div>
      </div>
      <footer><button className="btn btn-ghost" onClick={() => {setDraft({...defaultFilter,local:draft.local});setSearch("");}}>重置筛选</button>
        <button className="btn btn-primary" onClick={() => apply(draft)}><Check size={16}/>应用</button></footer>
    </section>
  </dialog>,document.body);
}
