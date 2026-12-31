import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import "../styles/pages-usage.css";
import { mobileApi, UsageDailyPoint, UsageReport, UsageSourceKey } from "../api/mobileClient";
import { useRefreshPulse, type RailAction } from "../api/railActions";
import { SelectField } from "../components/SelectField";

type ActivityMode = "daily" | "weekly" | "cumulative";

interface UsageMobilePageProps {
  active: boolean;
  connected: boolean;
  connectError?: string;
  onOpenConnect: () => void;
  onRailActions?: (actions: RailAction[]) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

const SOURCE_TABS: Array<{ key: UsageSourceKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "codex", label: "Codex" },
  { key: "antigravity", label: "AG" },
  { key: "dsh", label: "DSH" },
];

const SOURCE_BADGE: Record<string, { label: string; color: string; bg: string }> = {
  codex: { label: "Codex", color: "var(--accent-3)", bg: "rgba(167, 139, 250, 0.16)" },
  antigravity: { label: "AG", color: "var(--accent-2)", bg: "rgba(56, 189, 248, 0.15)" },
  dsh: { label: "DSH", color: "var(--accent)", bg: "rgba(94, 234, 212, 0.15)" },
};

const HEAT_COLORS = [
  "var(--heat-empty, rgba(148, 163, 184, 0.12))",
  "var(--heat-low, rgba(94, 234, 212, 0.28))",
  "var(--heat-mid, rgba(94, 234, 212, 0.50))",
  "var(--heat-high, rgba(56, 189, 248, 0.74))",
  "var(--accent)",
];

function fmtZhTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1e8) {
    const v = n / 1e8;
    return `${v.toFixed(v >= 100 ? 1 : 2).replace(/\.?0+$/, "")}亿`;
  }
  if (n >= 1e4) {
    const v = n / 1e4;
    return `${v.toFixed(v >= 1000 ? 1 : 2).replace(/\.?0+$/, "")}万`;
  }
  return Math.round(n).toLocaleString("zh-CN");
}

function fmtExact(n: number): string {
  return Math.round(n || 0).toLocaleString("en-US");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function buildYearCalendar(year: number, dailyMap: Map<string, UsageDailyPoint>) {
  const start = new Date(year, 0, 1);
  const end = new Date(year, 11, 31);
  const cursor = new Date(start);
  cursor.setDate(cursor.getDate() - start.getDay());
  const weeks: Array<Array<{ key: string; inYear: boolean; data?: UsageDailyPoint }>> = [];
  const monthLabels: Array<{ month: number; weekIdx: number }> = [];
  const seen = new Set<number>();
  let weekIdx = 0;
  while (cursor <= end || cursor.getDay() !== 0) {
    const col: Array<{ key: string; inYear: boolean; data?: UsageDailyPoint }> = [];
    for (let r = 0; r < 7; r++) {
      const d = new Date(cursor);
      const inYear = d.getFullYear() === year;
      const k = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      if (inYear && d.getDate() === 1 && !seen.has(d.getMonth())) {
        seen.add(d.getMonth());
        monthLabels.push({ month: d.getMonth() + 1, weekIdx });
      }
      col.push({ key: k, inYear, data: inYear ? dailyMap.get(k) : undefined });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(col);
    weekIdx++;
    if (weekIdx > 55) break;
  }
  let maxTokens = 0;
  for (const pt of dailyMap.values()) {
    if (pt.tokens > maxTokens) maxTokens = pt.tokens;
  }
  return { weeks, monthLabels, maxTokens };
}

function heatLevel(tokens: number, maxTokens: number): number {
  if (tokens <= 0 || maxTokens <= 0) return 0;
  const r = tokens / maxTokens;
  if (r >= 0.72) return 4;
  if (r >= 0.42) return 3;
  if (r >= 0.16) return 2;
  return 1;
}

export const UsageMobilePage: React.FC<UsageMobilePageProps> = ({
  active,
  connected,
  connectError,
  onOpenConnect,
  onRailActions,
  onRegisterBackHandler,
}) => {
  const refreshPulse = useRefreshPulse(680);
  const [report, setReport] = useState<UsageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState<UsageSourceKey>("all");
  const [year, setYear] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<ActivityMode>("daily");
  const [selectedTip, setSelectedTip] = useState<{ title: string; lines: string[] } | null>(null);

  const loadReport = useCallback(
    async (opts?: { year?: number; source?: UsageSourceKey; refresh?: boolean; rebuild?: boolean }) => {
      if (!connected) return;
      const targetYear = opts?.year !== undefined ? opts.year : year;
      const targetSrc = opts?.source ?? source;
      if (!report && !opts?.refresh && !opts?.rebuild) setLoading(true);
      else setRefreshing(true);
      setError("");
      try {
        const res = opts?.rebuild
          ? await mobileApi.usageRefresh({ year: targetYear, source: targetSrc, rebuild: true })
          : opts?.refresh
          ? await mobileApi.usageRefresh({ year: targetYear, source: targetSrc })
          : await mobileApi.usageReport({ year: targetYear, source: targetSrc });
        if (!res?.ok || !Array.isArray(res.sources) || !Array.isArray(res.models) ||
            !Array.isArray(res.daily) || !res.totals ||
            ![res.totals.cost_usd, res.totals.cost_cny].every(Number.isFinite)) {
          setReport(null);
          throw new Error("电脑端统计数据不完整，请稍后刷新。");
        }
        setReport(res);
        if (targetYear === undefined && res.year) setYear(res.year);
      } catch (e: any) {
        setError(e?.message || "加载用量统计失败");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [connected, year, source, report]
  );

  useEffect(() => {
    if (!active || !connected) return;
    void loadReport({ year, source });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, connected, year, source]);

  const dailyMap = useMemo(() => {
    const m = new Map<string, UsageDailyPoint>();
    for (const d of report?.daily || []) m.set(d.day, d);
    return m;
  }, [report?.daily]);

  const effYear = report?.year || year || new Date().getFullYear();
  const calendar = useMemo(() => buildYearCalendar(effYear, dailyMap), [effYear, dailyMap]);

  const weeklySeries = useMemo(() => {
    return calendar.weeks.map((col, idx) => {
      let tokens = 0;
      let events = 0;
      const inYearDays = col.filter((c) => c.inYear);
      for (const c of inYearDays) {
        if (c.data) {
          tokens += c.data.tokens;
          events += c.data.events;
        }
      }
      return {
        idx,
        label: `${inYearDays[0]?.key || ""} ~ ${inYearDays[inYearDays.length - 1]?.key || ""}`,
        tokens,
        events,
      };
    });
  }, [calendar.weeks]);

  const cumulativeSeries = useMemo(() => {
    let run = 0;
    return [...(report?.daily || [])]
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((d) => {
        run += d.tokens;
        return { day: d.day, cum: run, dayTokens: d.tokens };
      });
  }, [report?.daily]);

  const maxModel = useMemo(
    () => Math.max(1, ...(report?.models || []).map((m) => m.tokens)),
    [report?.models]
  );

  const totalAllSources = useMemo(
    () => (report?.sources || []).reduce((acc, s) => acc + s.tokens, 0),
    [report?.sources]
  );

  const railHandlersRef = useRef({
    refresh: () => {
      refreshPulse.trigger();
      void loadReport({ refresh: true });
    },
    rebuild: () => {
      refreshPulse.trigger();
      void loadReport({ rebuild: true });
    },
  });
  railHandlersRef.current = {
    refresh: () => {
      refreshPulse.trigger();
      void loadReport({ refresh: true });
    },
    rebuild: () => {
      refreshPulse.trigger();
      void loadReport({ rebuild: true });
    },
  };

  const selectedTipRef = useRef(selectedTip);
  selectedTipRef.current = selectedTip;
  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (selectedTipRef.current) {
        setSelectedTip(null);
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler]);

  const isRefreshSpinning = refreshing || refreshPulse.pulsing;

  useEffect(() => {
    if (!onRailActions) return;
    onRailActions([
      {
        id: "usage-refresh",
        label: "刷新",
        title: "刷新用量统计",
        icon: <RefreshCw size={15} />,
        tone: "accent",
        spinning: isRefreshSpinning,
        disabled: !connected || refreshing,
        onClick: () => railHandlersRef.current.refresh(),
      },
      {
        id: "usage-rebuild",
        label: "重建",
        title: "重建三端用量索引",
        icon: <RotateCcw size={15} />,
        disabled: !connected || refreshing,
        onClick: () => railHandlersRef.current.rebuild(),
      },
    ]);
  }, [onRailActions, connected, refreshing, isRefreshSpinning]);

  if (!connected && !report) {
    return (
      <div className="empty" style={{ flex: 1 }}>
        <div className="empty-icon"><BarChart3 size={24} /></div>
        <div className="empty-title">连接电脑后查看三端用量统计</div>
        <div className="empty-hint">
          {connectError || "实时读取电脑端 Codex、Antigravity 与 DeepSeek Harness 的 Token 消耗与费用统计。"}
        </div>
        <button className="btn btn-primary" onClick={onOpenConnect}>前往设备互联</button>
      </div>
    );
  }

  const t = report?.totals;
  const dshAcc = report?.dsh_account;
  const dshSplit = report?.dsh_split;
  const pricingPct = t ? Math.round((t.priced_tokens_ratio || 0) * 100) : 0;

  const costMain = !t
    ? "—"
    : source === "codex"
    ? `$${t.cost_usd.toFixed(2)}`
    : source === "dsh"
    ? `¥${t.cost_cny.toFixed(2)}`
    : source === "antigravity"
    ? "暂无单价"
    : t.cost_usd > 0 && t.cost_cny > 0
    ? `$${t.cost_usd.toFixed(2)} + ¥${t.cost_cny.toFixed(2)}`
    : t.cost_usd > 0
    ? `$${t.cost_usd.toFixed(2)}`
    : `¥${t.cost_cny.toFixed(2)}`;

  const costSub = !t
    ? ""
    : source === "dsh" && dshAcc?.available && dshAcc.balance_cny != null
    ? `余额 ¥${dshAcc.balance_cny.toFixed(2)} · 今日 ¥${(dshAcc.today_usage_cny ?? 0).toFixed(2)}`
    : source === "antigravity"
    ? "内部模型无公开单价"
    : `覆盖 ${pricingPct}%${dshAcc?.available && dshAcc.balance_cny != null ? ` · DSH 余 ¥${dshAcc.balance_cny.toFixed(2)}` : ""}`;

  return (
    <div className="scroll-y m-usage-page">
      {/* Header & Source Filter */}
      <div className="m-usage-head">
        <h2 className="m-usage-title">
          <BarChart3 size={19} />
          用量统计
        </h2>
        <div className="m-usage-actions outer-rail-moved">
          <button className="btn btn-ghost btn-sm" disabled={refreshing} onClick={() => void loadReport({ refresh: true })}>
            <RefreshCw size={13} className={refreshing ? "spin" : ""} /> 刷新
          </button>
          <button className="btn btn-ghost btn-sm btn-icon" disabled={refreshing} onClick={() => void loadReport({ rebuild: true })} title="重建索引" aria-label="重建索引">
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <div className="segmented m-usage-seg" role="tablist" aria-label="用量来源">
        {SOURCE_TABS.map((tab) => {
          const isAct = source === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isAct}
              className={`segmented-btn ${isAct ? "active" : ""}`}
              onClick={() => {
                setSource(tab.key);
                setSelectedTip(null);
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="m-usage-error">{error}</div>
      )}

      {loading && !report ? (
        <div className="m-usage-loading"><Loader2 size={16} className="spin" /> 正在读取电脑端统计...</div>
      ) : report && (
        <>
          {/* 2x2 KPI Cards */}
          <div className="m-usage-kpis">
            <div className="stat" style={{ ["--stat-accent" as string]: "var(--accent-2)" }}>
              <div className="stat-label">本机 Tokens</div>
              <div className="stat-value">{fmtZhTokens(t?.total_tokens || 0)}</div>
              <div className="stat-sub">{fmtExact(t?.event_count || 0)} 条 · {t?.active_days || 0} 活跃日</div>
            </div>
            <div className="stat" style={{ ["--stat-accent" as string]: "var(--accent)" }}>
              <div className="stat-label">{source === "dsh" ? "累计输入（参考）" : "输入 Tokens"}</div>
              <div className="stat-value">
                {source === "dsh" ? (dshSplit?.available ? fmtZhTokens(dshSplit.input_tokens || 0) : "未分项") : fmtZhTokens(t?.input_tokens || 0)}
              </div>
              <div className="stat-sub">
                {source === "dsh"
                  ? dshSplit?.available ? `缓存命中 ${((dshSplit.cache_hit_ratio || 0) * 100).toFixed(1)}%` : "事件账本仅总量"
                  : `输出 ${fmtZhTokens(t?.output_tokens || 0)} · 缓存 ${fmtZhTokens(t?.cached_input_tokens || 0)}`}
              </div>
            </div>
            <div className="stat" style={{ ["--stat-accent" as string]: "var(--accent-3)" }}>
              <div className="stat-label">推理 Tokens</div>
              <div className="stat-value">{fmtZhTokens(t?.reasoning_output_tokens || 0)}</div>
              <div className="stat-sub">包含在输出中</div>
            </div>
            <div className="stat" style={{ ["--stat-accent" as string]: "var(--usage-cost, #F5B041)" }}>
              <div className="stat-label">{source === "dsh" ? "实付费用" : "费用汇总"}</div>
              <div className="stat-value" style={costMain.length > 10 ? { fontSize: 17 } : undefined}>{costMain}</div>
              <div className="stat-sub">{costSub}</div>
            </div>
          </div>

          {/* Source Breakdown Chips on All */}
          {source === "all" && (
            <div className="m-usage-sources">
              {report.sources.map((s) => {
                const pct = totalAllSources > 0 ? (s.tokens / totalAllSources) * 100 : 0;
                const b = SOURCE_BADGE[s.source];
                return (
                  <button
                    key={s.source}
                    type="button"
                    className="card card-interactive m-usage-source"
                    onClick={() => setSource(s.source)}
                  >
                    <div className="m-usage-source-label" style={{ color: b.color }}>{b.label}</div>
                    <div className="m-usage-source-value">{fmtZhTokens(s.tokens)}</div>
                    <div className="m-usage-bar">
                      <i style={{ width: `${Math.max(pct > 0 ? 4 : 0, Math.min(100, pct))}%`, background: b.color }} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Token Activity Card */}
          <div className="card m-usage-card">
            <div className="m-usage-card-head">
              <h3 className="m-usage-card-title">Token 活动</h3>
              <div className="m-usage-controls">
                <SelectField
                  className="field-select m-usage-year"
                  value={String(effYear)}
                  onChange={(v) => setYear(Number(v))}
                  ariaLabel="选择年份"
                  title="选择年份"
                  options={(report.available_years || [effYear]).map((y) => ({
                    value: String(y),
                    label: `${y}年`,
                  }))}
                />
                <div className="segmented" role="tablist" aria-label="活动展示方式">
                  {([["daily", "天"], ["weekly", "周"], ["cumulative", "累计"]] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={mode === k}
                      className={`segmented-btn ${mode === k ? "active" : ""}`}
                      onClick={() => { setMode(k); setSelectedTip(null); }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {mode === "daily" && (
              <div className="m-usage-heat-scroll">
                <div className="m-usage-heat">
                  <div className="m-usage-heat-weeks">
                    {calendar.weeks.map((col, wi) => (
                      <div key={wi} className="m-usage-heat-week">
                        {col.map((c) => {
                          if (!c.inYear) return <div key={c.key} className="m-usage-heat-cell" />;
                          const tok = c.data?.tokens || 0;
                          return (
                            <div
                              key={c.key}
                              onClick={() =>
                                setSelectedTip({
                                  title: c.key,
                                  lines: c.data
                                    ? [
                                        `总计：${fmtZhTokens(c.data.tokens)}（${c.data.events} 条）`,
                                        ...(c.data.input_tokens > 0 ? [`输入 ${fmtZhTokens(c.data.input_tokens)} · 输出 ${fmtZhTokens(c.data.output_tokens)}`] : []),
                                        ...(c.data.cost_usd > 0 ? [`Codex 约 $${c.data.cost_usd.toFixed(2)}`] : []),
                                        ...(c.data.cost_cny > 0 ? [`DSH 实付 ¥${c.data.cost_cny.toFixed(2)}`] : []),
                                      ]
                                    : ["无活动记录"],
                                })
                              }
                              className="m-usage-heat-cell"
                              style={{ background: HEAT_COLORS[heatLevel(tok, calendar.maxTokens)] }}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                  <div className="m-usage-heat-months">
                    {calendar.monthLabels.map((ml) => (
                      <span key={ml.month} style={{ left: ml.weekIdx * 15 }}>
                        {ml.month}月
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {mode === "weekly" && (
              <div className="m-usage-chart">
                {(() => {
                  const maxW = Math.max(1, ...weeklySeries.map((w) => w.tokens));
                  const vw = 500;
                  const vh = 120;
                  const bw = Math.max(3, vw / Math.max(1, weeklySeries.length) - 2);
                  return (
                    <svg viewBox={`0 0 ${vw} ${vh + 16}`} style={{ width: "100%", height: "100%" }}>
                      {weeklySeries.map((w, i) => {
                        const h = w.tokens > 0 ? Math.max(3, (w.tokens / maxW) * (vh - 8)) : 2;
                        return (
                          <rect
                            key={w.idx}
                            x={(i / Math.max(1, weeklySeries.length)) * vw + 1}
                            y={vh - h}
                            width={bw}
                            height={h}
                            rx={2}
                            fill={w.tokens > 0 ? "var(--accent)" : "rgba(148,163,184,0.14)"}
                            onClick={() => setSelectedTip({ title: w.label, lines: [`周总计：${fmtZhTokens(w.tokens)}`, `请求：${w.events} 条`] })}
                          />
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            )}

            {mode === "cumulative" && cumulativeSeries.length > 0 && (
              <div className="m-usage-chart">
                {(() => {
                  const vw = 500;
                  const vh = 120;
                  const maxC = Math.max(1, cumulativeSeries[cumulativeSeries.length - 1].cum);
                  const pts = cumulativeSeries.map((p, i) => ({
                    ...p,
                    x: cumulativeSeries.length === 1 ? vw / 2 : (i / (cumulativeSeries.length - 1)) * vw,
                    y: vh - (p.cum / maxC) * (vh - 12) - 2,
                  }));
                  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
                  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${vh} L${pts[0].x.toFixed(1)},${vh} Z`;
                  return (
                    <svg viewBox={`0 0 ${vw} ${vh + 16}`} style={{ width: "100%", height: "100%" }}>
                      <defs>
                        <linearGradient id="mobUsageGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.42" />
                          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
                        </linearGradient>
                      </defs>
                      <path d={area} fill="url(#mobUsageGrad)" />
                      <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.2} />
                    </svg>
                  );
                })()}
              </div>
            )}

            {selectedTip && (
              <div className="m-usage-tip">
                <strong>{selectedTip.title}</strong>
                {selectedTip.lines.map((ln, idx) => (
                  <div key={idx}>{ln}</div>
                ))}
              </div>
            )}

            <div className="m-usage-foot">
              <span>{effYear}年 · {fmtExact(t?.total_tokens || 0)} Tokens</span>
              {mode === "daily" && (
                <span className="m-usage-legend">
                  少
                  {HEAT_COLORS.map((c, i) => (
                    <i key={i} style={{ background: c }} />
                  ))}
                  多
                </span>
              )}
            </div>
          </div>

          {/* Model Distribution Card */}
          <div className="card m-usage-card">
            <div className="m-usage-card-head">
              <h3 className="m-usage-card-title">模型分布</h3>
              <span className="chip">{report.models.length} 个模型</span>
            </div>
            <div className="m-usage-models">
              {report.models.map((m) => {
                const pct = Math.max(1, Math.min(100, (m.tokens / maxModel) * 100));
                const b = SOURCE_BADGE[m.source] || { label: m.source_label, color: "var(--accent-3)", bg: "rgba(139,92,246,0.16)" };
                return (
                  <div
                    key={`${m.source}:${m.model}`}
                    onClick={() =>
                      setSelectedTip({
                        title: `${m.model} (${m.source_label})`,
                        lines: [
                          `总计：${fmtZhTokens(m.tokens)}（${fmtExact(m.events)} 条）`,
                          ...(m.input_tokens > 0 ? [`输入 ${fmtZhTokens(m.input_tokens)} · 输出 ${fmtZhTokens(m.output_tokens)}`] : []),
                          ...(m.cost_usd > 0 ? [`参考费用：$${m.cost_usd.toFixed(2)}`] : []),
                          ...(m.cost_cny > 0 ? [`实付费用：¥${m.cost_cny.toFixed(2)}`] : []),
                        ],
                      })
                    }
                    className="m-usage-model"
                  >
                    <div className="m-usage-model-head">
                      <span className="m-usage-model-name">
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>{m.model}</span>
                        {source === "all" && (
                          <span className="badge" style={{ background: b.bg, color: b.color }}>
                            {b.label}
                          </span>
                        )}
                      </span>
                      <span className="m-usage-model-value">{fmtZhTokens(m.tokens)}</span>
                    </div>
                    <div className="progress">
                      <div className="progress-bar" style={{ width: `${pct}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${b.color} 40%, transparent) 0%, ${b.color} 100%)` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};


