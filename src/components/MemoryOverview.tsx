import React, { useMemo } from "react";
import { ArrowUpRight, CircleHelp, Files, Pin } from "lucide-react";
import { defaultFilter, matchesScope, tagOptions, type MemoryScope } from "../api/memorySearch";
import type { MemoryItem } from "../api/mobileClient";

interface Props {
  items: MemoryItem[];
  space: string;
  name: string;
  focus: (scope:MemoryScope, tag:string, pin?:boolean) => void;
}

export function MemoryOverview({items,space,name,focus}: Props) {
  const {decisions,checks,pins,tags} = useMemo(() => {
    const scopeRows=space === "all" ? items : items.filter(row => row.space_id === space);
    const decisions=scopeRows.filter(m => matchesScope(m,space,"all",{...defaultFilter,scope:"decision"})).length;
    const checks=scopeRows.filter(m => m.status === "pending_confirm").length;
    const pins=scopeRows.filter(m => m.pinned).length;
    return {decisions,checks,pins,tags:tagOptions(scopeRows,space).slice(0,8)};
  },[items,space]);
  const options = [
    { key:"decision", name:"决策与约定", count:decisions, icon:Files, pick:()=>focus("decision","") },
    { key:"pending", name:"待确认", count:checks, icon:CircleHelp, pick:()=>focus("pending","") },
    { key:"pinned", name:"已置顶", count:pins, icon:Pin, pick:()=>focus("all","",true) },
  ];
  return <div className="scroll-y mf-overview">
    <div className="mf-overview-inner">
      <div className="mf-eyebrow">空间概览</div>
      <h2>{name}</h2>
      <p>点选下方分类或标签，在左侧查看相关记忆。</p>
      <div className="mf-shortcuts">
        {options.map(({key,name,count,icon:Icon,pick}) =>
          <button key={key} data-type={key} disabled={!count} onClick={pick}>
            <Icon size={18}/><span>{name}</span><strong>{count}</strong><ArrowUpRight size={15}/>
          </button>)}
      </div>
      {!!tags.length && <>
        <h3>常用标签</h3>
        <div className="mf-quick-tags">{tags.map(t => <button title={t.label} key={t.label}
          onClick={() => focus("all",t.label)}><span>#{t.label}</span><small>{t.count}</small></button>)}</div>
      </>}
    </div>
  </div>;
}
