import { useEffect, useMemo, useState } from 'react'
import {
  get,
  getCockpitSummary,
  getWasteAudit,
  type CockpitSummary,
  type WasteAuditGranularity,
  type WasteAuditResponse,
  type WasteAuditRisk,
  type WasteAuditSort,
} from '../lib/api'
import RankPanel, { type RankPanelData } from './RankPanel'
import { AttributionSection } from './cockpit/AttributionSection'
import { ConflictsTable } from './cockpit/ConflictsTable'
import { FunnelPanel } from './cockpit/FunnelPanel'
import { MarketSection } from './cockpit/MarketSection'
import { KeywordsSection, PortfoliosSection } from './cockpit/PortfoliosAndKeywords'
import { WasteAuditPanel } from './cockpit/WasteAuditPanel'

const WINDOW_DAYS: (7 | 14 | 30)[] = [7, 14, 30]

export type CockpitProps = {
  signal?: number
  onRefreshFresh?: () => void
  onFocusDecision: (decisionId: number) => void
  onAskChat: (prompt: string) => void
}

export default function Cockpit({
  signal,
  onRefreshFresh,
  onFocusDecision,
  onAskChat,
}: CockpitProps) {
  const [days, setDays] = useState<7 | 14 | 30>(14)
  const [portfolio, setPortfolio] = useState<string | null>(null)
  const [granularity, setGranularity] = useState<WasteAuditGranularity>('keyword')
  const [risk, setRisk] = useState<WasteAuditRisk>('all')
  const [sort, setSort] = useState<WasteAuditSort>('cost')
  const [rootFilter, setRootFilter] = useState<string | null>(null)
  const [wasteNonce, setWasteNonce] = useState(0)

  const [data, setData] = useState<CockpitSummary | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const [waste, setWaste] = useState<WasteAuditResponse | null>(null)
  const [wasteLoading, setWasteLoading] = useState<boolean>(true)
  const [wasteErr, setWasteErr] = useState<string | null>(null)

  const [rank, setRank] = useState<RankPanelData | null>(null)

  // 漏斗与总表随 days / portfolio / signal 刷新
  useEffect(() => {
    let alive = true
    setErr(null)
    getCockpitSummary(days, portfolio)
      .then((res) => {
        if (alive) setData(res)
      })
      .catch((e: unknown) => {
        if (alive) setErr(String((e as Error)?.message || e))
      })
    return () => {
      alive = false
    }
  }, [days, portfolio, signal])

  // 浪费审计随上下文与筛选参数刷新
  useEffect(() => {
    let alive = true
    setWasteLoading(true)
    setWasteErr(null)
    getWasteAudit({ granularity, days, portfolio, risk, sort, limit: 50 })
      .then((res) => {
        if (alive) setWaste(res)
      })
      .catch((e: unknown) => {
        if (alive) setWasteErr(String((e as Error)?.message || e))
      })
      .finally(() => {
        if (alive) setWasteLoading(false)
      })
    return () => {
      alive = false
    }
  }, [granularity, days, portfolio, risk, sort, signal, wasteNonce])

  // 位次面板单独取数，不拖累主屏
  useEffect(() => {
    let alive = true
    get<RankPanelData>('/cockpit/rank')
      .then((r) => {
        if (alive) setRank(r)
      })
      .catch(() => {
        if (alive) setRank(null)
      })
    return () => {
      alive = false
    }
  }, [signal])

  const portfolioNames = useMemo(() => {
    const seen = new Set<string>()
    const list: string[] = []
    const add = (name: string | null | undefined) => {
      if (name && !seen.has(name)) {
        seen.add(name)
        list.push(name)
      }
    }
    for (const p of waste?.portfolios ?? []) {
      add(typeof p === 'string' ? p : p.name)
    }
    const sumP = (data?.portfolios as any)?.portfolios
    if (Array.isArray(sumP)) {
      for (const p of sumP) add(p?.name)
    }
    return list
  }, [waste?.portfolios, data?.portfolios])

  const tailDays = waste?.window?.excluded_tail_days ?? 2
  const scope = waste?.scope

  return (
    <div>
      {/* 顶部全局上下文栏：投放组合 + 窗口天数 + 归因滞后说明 */}
      <div className="card tight context-bar">
        <div className="context-bar-row">
          <div className="context-field">
            <label htmlFor="cockpit-portfolio" className="context-label">
              投放组合
            </label>
            <select
              id="cockpit-portfolio"
              className="context-select"
              value={portfolio ?? ''}
              onChange={(e) => {
                setPortfolio(e.target.value || null)
                setRootFilter(null)
              }}
            >
              <option value="">全店（全部组合）</option>
              {portfolioNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="context-field">
            <span className="context-label">观察窗口</span>
            <div className="segmented" role="group" aria-label="观察窗口">
              {WINDOW_DAYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={days === d ? 'on' : ''}
                  onClick={() => setDays(d)}
                >
                  {d} 天
                </button>
              ))}
            </div>
          </div>

          <div className="context-meta small muted">
            {scope && (
              <span
                className={`tag ${scope.in_engine_scope ? 'ok' : 'low'}`}
                title={scope.engine_scope_label}
              >
                {scope.in_engine_scope ? '引擎分析范围' : '含范围外组合'}
              </span>
            )}
            <span>
              已排除近 {tailDays} 天未结算归因
              {waste?.window?.latest_data_date
                ? ` · 数据最新至 ${waste.window.latest_data_date}`
                : ''}
            </span>
          </div>
        </div>
      </div>

      {/* ① 7 KPI + 账户漏斗趋势 */}
      {err ? (
        <div className="err" style={{ marginBottom: 14 }}>
          打不开驾驶舱汇总：{err}
        </div>
      ) : !data ? (
        <div className="note" style={{ marginBottom: 14 }}>
          读取汇总中…
        </div>
      ) : (
        <FunnelPanel
          funnel={data.funnel}
          attribution={data.attribution}
          portfolio={portfolio}
          immatureDays={tailDays}
        />
      )}

      {/* ② 浪费审计（默认展开，紧跟漏斗面板） */}
      <WasteAuditPanel
        data={waste}
        loading={wasteLoading}
        err={wasteErr}
        granularity={granularity}
        risk={risk}
        sort={sort}
        rootFilter={rootFilter}
        onGranularityChange={(g) => {
          setGranularity(g)
          if (g === 'root') setRootFilter(null)
        }}
        onRiskChange={setRisk}
        onSortChange={setSort}
        onClearRootFilter={() => setRootFilter(null)}
        onDrillRoot={(r, targetGranularity) => {
          setRootFilter(r)
          setGranularity(targetGranularity)
        }}
        onRefresh={() => setWasteNonce((n) => n + 1)}
        onRefreshFresh={onRefreshFresh}
        onFocusDecision={onFocusDecision}
        onAskChat={onAskChat}
      />

      {data && (
        <>
          <PortfoliosSection portfolios={data.portfolios} />
          <ConflictsTable conflicts={data.conflicts} />
          <KeywordsSection keywords={data.keywords} />
          <MarketSection market={data.market} />
          <RankPanel data={rank} />
          <AttributionSection attribution={data.attribution} />
        </>
      )}
    </div>
  )
}
