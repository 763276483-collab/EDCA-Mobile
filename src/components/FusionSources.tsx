import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Files, Layers3, RefreshCw } from "lucide-react";
import { cachedFusionSources, fusionIds, onlineFusionSources, StaleFusion } from "../api/memoryFusion";
import { mobileApi, type FusionSource, type MemoryItem } from "../api/mobileClient";
import { isMemoryDenied, localStamp } from "../api/memorySync";
import "../styles/fusion-sources.css";

interface Props {
  item: MemoryItem;
  cached: MemoryItem[];
  online: boolean;
  onDenied: () => void;
  onStale: (item: MemoryItem) => void;
}

type Detail = "closed" | "loading" | "unavailable" | "retry" | FusionSource[];

function agentLabel(source?: string) {
  if (source === "manual") return "手动记录";
  if (source === "user_revision") return "手动修订";
  return source || "来源记录";
}

// Both mobile reading views use the same explicit disclosure. Only this
// mounted, visible detail owns the transient online quotations.
export function FusionSources({item, cached, online, onDenied, onStale}: Props) {
  const panel = useId();
  const [detail, setDetail] = useState<Detail>("closed");
  const request = useRef<AbortController | null>(null);
  const ids = fusionIds(item);
  const meta = item.fusion;
  const open = detail !== "closed";
  const close = () => {
    request.current?.abort();
    request.current = null;
    setDetail("closed");
  };

  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      request.current?.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);

  const show = async () => {
    if (!ids || document.hidden) return;
    request.current?.abort();
    if (!online) {
      setDetail(cachedFusionSources(item, cached) || "unavailable");
      return;
    }
    const controller = request.current = new AbortController();
    setDetail("loading");
    try {
      const sources = await onlineFusionSources(mobileApi, item, controller.signal);
      if (!controller.signal.aborted && !document.hidden) setDetail(sources);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isMemoryDenied(error)) { close(); onDenied(); return; }
      if (error instanceof StaleFusion) { close(); onStale(item); return; }
      setDetail("retry");
    }
  };

  return <section className="mfu" aria-label="融合摘要">
    <div className="mfu-heading"><Layers3 size={16} aria-hidden/>
      <strong>融合摘要</strong><span>非逐字原话</span>
    </div>
    <div className="mfu-summary">{item.summary || "暂无摘要正文"}</div>
    {!ids ? <div className="mfu-note">旧版融合，来源未核验。需在桌面端核对。</div> : <>
      {(meta?.auto_eligible === false || meta?.state === "review") &&
        <div className="mfu-note">{meta.state === "review" && "需逐条核对。"}仅供主动查阅，不会自动带入对话。</div>}
      {meta?.strategy === "supersede_sources" &&
        <div className="mfu-note">重复来源已收起，原记录仍保留。</div>}
      <button type="button" className="mfu-disclose" aria-controls={panel} aria-expanded={open}
              onClick={() => open ? close() : void show()}>
        <Files size={16} aria-hidden/>
        <span>{open ? "收起" : "核对"} {ids.length} 条来源</span>
        {meta?.evidence_groups && <small>{meta.evidence_groups} 个出处分组</small>}
        <ChevronDown size={16} aria-hidden/>
      </button>
      <div id={panel} className="mfu-detail" hidden={!open} aria-busy={detail === "loading"}>
        {detail === "loading" && <div role="status" className="mfu-state">正在核对电脑端来源…</div>}
        {detail === "unavailable" && <div role="status" className="mfu-state">
          手机未缓存全部原记录。连接电脑后可在线核对。</div>}
        {detail === "retry" && <div role="status" className="mfu-state">
          暂时无法读取电脑端来源。
          <button type="button" className="mfu-retry" onClick={() => void show()}><RefreshCw size={14}/>重试</button>
        </div>}
        {Array.isArray(detail) && <>
          <div className="mfu-provenance">{online ? "电脑端核对 · 原文不另存到手机" : "本机缓存 · 内容以上次同步为准"}</div>
          <ol>{detail.map((source, i) => <li key={source.memory_id}>
            <div className="mfu-meta">
              <span className="mfu-index">{i + 1}</span>
              <span>{agentLabel(source.source_agent)}</span>
              {source.recorded_at && <time dateTime={source.recorded_at}>{localStamp(source.recorded_at)}</time>}
            </div>
            <div className="mfu-quote">{source.verbatim_quote || source.summary}</div>
            <div className="mfu-type">
              {source.verbatim_quote ? "原文" : "来源摘要"}
              {meta?.source_groups?.[i] && <span>出处组 {meta.source_groups[i]}</span>}
            </div>
          </li>)}</ol>
        </>}
      </div>
    </>}
  </section>;
}
