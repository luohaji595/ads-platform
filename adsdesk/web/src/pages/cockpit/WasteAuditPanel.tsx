import { Fragment, useEffect, useState } from 'react'
import CopyButton from '../../components/CopyButton'
import MetricCell, { formatMetric } from '../../components/MetricCell'
import {
  approveDecision,
  type WasteAuditGranularity,
  type WasteAuditItem,
  type WasteAuditResponse,
  type WasteAuditRisk,
  type WasteAuditRoot,
  type WasteAuditSort,
} from '../../lib/api'
import { showValue } from '../approval/shared'

export type WasteAuditPanelProps = {
  data: WasteAuditResponse | null
  loading: boolean
  err: string | null
  granularity: WasteAuditGranularity
  risk: WasteAuditRisk
  sort: WasteAuditSort
  rootFilter: string | null
  onGranularityChange: (g: WasteAuditGranularity) => void
  onRiskChange: (r: WasteAuditRisk) => void
  onSortChange: (s: WasteAuditSort) => void
  onClearRootFilter: () => void
  onDrillRoot: (root: string, targetGranularity: 'keyword' | 'search_term') => void
  onRefresh: () => void
  onRefreshFresh?: () => void
  onFocusDecision: (decisionId: number) => void
  onAskChat: (prompt: string) => void
}

const GRANULARITY_OPTS: { key: WasteAuditGranularity; label: string }[] = [
  { key: 'keyword', label: '投放词' },
  { key: 'search_term', label: '搜索词' },
  { key: 'root', label: '词根聚合' },
]

const RISK_OPTS: { key: WasteAuditRisk; label: string }[] = [
  { key: 'all', label: '全部风险' },
  { key: 'stop_loss', label: '达止损线' },
  { key: 'zero_orders', label: '零单消耗' },
  { key: 'high_acos', label: '高 ACOS' },
]

const SORT_OPTS: { key: WasteAuditSort; label: string }[] = [
  { key: 'cost', label: '按花费' },
  { key: 'units', label: '按止损倍数' },
  { key: 'clicks', label: '按点击' },
  { key: 'excess', label: '按超额' },
]

const RISK_TAG: Record<string, { label: string; cls: string }> = {
  stop_loss: { label: '止损线', cls: 'over' },
  zero_orders: { label: '零单', cls: 'near' },
  zero_order: { label: '零单', cls: 'near' },
  high_acos: { label: '高 ACOS', cls: 'medium' },
  cooldown: { label: '冷却中', cls: 'low' },
}

const DECISION_STATUS: Record<string, { label: string; cls: string }> = {
  proposed: { label: '待批', cls: 'near' },
  observing: { label: '观察中', cls: 'medium' },
  approved: { label: '已批', cls: 'ok' },
  executed: { label: '已改', cls: 'ok' },
  rejected: { label: '已拒', cls: 'low' },
}

function buildCopyText(item: WasteAuditItem): string {
  const names = Array.from(
    new Set((item.campaigns || []).map((c) => c.campaign_name).filter(Boolean)),
  )
  return names.length > 0 ? `${names.join(' / ')} | ${item.label}` : item.label
}

function buildChatPrompt(item: WasteAuditItem, data: WasteAuditResponse): string {
  const kind = item.granularity === 'search_term' ? '搜索词' : '投放词'
  const scopeText = data.scope.portfolio ? `组合「${data.scope.portfolio}」` : '全店'
  const acosText = formatMetric(item.acos, {
    kind: 'acos',
    orders: item.orders,
    sales: item.sales,
  })
  const unitsText =
    item.stop_loss_units != null
      ? `，累计花掉 ${item.stop_loss_units.toFixed(2)} 单允许额`
      : ''
  const decText = item.decision
    ? `，已关联决策 #${item.decision.decision_id}（${item.decision.rule_id} · ${item.decision.status}）`
    : ''
  return `请基于台账与数据，诊断${kind}「${item.label}」（${scopeText}，近 ${data.window.days} 天 ${data.window.start}~${data.window.end}）：点击 ${item.clicks}、订单 ${item.orders}、花费 ${formatMetric(item.cost, { kind: 'money' })}、销售额 ${formatMetric(item.sales, { kind: 'money' })}、ACOS ${acosText}${unitsText}${decText}。建议继续观察、降价还是停用/否词？`
}

function buildRootChatPrompt(r: WasteAuditRoot, data: WasteAuditResponse): string {
  const scopeText = data.scope.portfolio ? `组合「${data.scope.portfolio}」` : '全店'
  const acosText = formatMetric(r.acos, {
    kind: 'acos',
    orders: r.orders,
    sales: r.sales,
  })
  return `请帮我诊断词根「${r.root}」（${scopeText}，近 ${data.window.days} 天）：共包含 ${r.term_count} 个词（零单词 ${r.zero_order_term_count} 个），总点击 ${r.clicks}、订单 ${r.orders}、总花费 ${formatMetric(r.cost, { kind: 'money' })}、零单花费 ${formatMetric(r.zero_order_cost, { kind: 'money' })}、ACOS ${acosText}，代表词：${r.sample_terms.join(' / ')}。该词根是否应该收紧出价或批量否词？`
}

function aovSourceLabel(src: string | null | undefined): string {
  if (src === 'portfolio') return '本组合口径'
  if (src === 'account_fallback') return '全店兜底'
  return '暂无客单价'
}

const TOKEN_RE = /[a-z0-9\u4e00-\u9fff]+/g

function tokenizeLabel(text: string): string[] {
  return text.toLowerCase().match(TOKEN_RE) ?? []
}

function matchesRootToken(label: string, root: string): boolean {
  const rootTokens = tokenizeLabel(root)
  if (rootTokens.length === 0) return false
  const labelTokens = tokenizeLabel(label)
  if (rootTokens.length === 1) return labelTokens.includes(rootTokens[0])
  for (let i = 0; i <= labelTokens.length - rootTokens.length; i += 1) {
    if (rootTokens.every((t, j) => labelTokens[i + j] === t)) return true
  }
  return false
}

export function WasteAuditPanel({
  data,
  loading,
  err,
  granularity,
  risk,
  sort,
  rootFilter,
  onGranularityChange,
  onRiskChange,
  onSortChange,
  onClearRootFilter,
  onDrillRoot,
  onRefresh,
  onRefreshFresh,
  onFocusDecision,
  onAskChat,
}: WasteAuditPanelProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [expandedRoot, setExpandedRoot] = useState<string | null>(null)
  const [overrideDraft, setOverrideDraft] = useState<Record<number, string>>({})
  const [overrideBusy, setOverrideBusy] = useState<number | null>(null)
  const [overrideMsg, setOverrideMsg] = useState<Record<number, { ok: boolean; text: string }>>({})

  useEffect(() => {
    setExpandedKey(null)
    setExpandedRoot(null)
  }, [granularity, risk, sort, data?.scope.portfolio, data?.window.days])

  async function handleOverride(decisionId: number) {
    const reason = (overrideDraft[decisionId] || '').trim()
    if (reason.length < 8) return
    setOverrideBusy(decisionId)
    setOverrideMsg((prev) => {
      const next = { ...prev }
      delete next[decisionId]
      return next
    })
    try {
      await approveDecision({
        decision_id: decisionId,
        status: 'approved',
        override: true,
        override_reason: reason,
      })
      setOverrideMsg((prev) => ({
        ...prev,
        [decisionId]: { ok: true, text: `#${decisionId} 已强制批准，请在审批台生成执行单或标已改` },
      }))
      setOverrideDraft((prev) => ({ ...prev, [decisionId]: '' }))
      onRefresh()
      onRefreshFresh?.()
    } catch (e: unknown) {
      setOverrideMsg((prev) => ({
        ...prev,
        [decisionId]: { ok: false, text: String((e as Error)?.message || e) },
      }))
    } finally {
      setOverrideBusy(null)
    }
  }

  const summary = data?.summary
  const baseline = data?.baseline
  const allItems = data?.items ?? []
  const filteredItems =
    rootFilter && granularity !== 'root'
      ? allItems.filter((it) => matchesRootToken(it.label, rootFilter))
      : allItems
  const roots = data?.roots ?? []

  return (
    <div className="card wa-panel">
      <h2>
        浪费审计
        <span className="sub">
          {data
            ? `${data.scope.portfolio || '全店'} · ${data.window.start} ~ ${data.window.end} · 命中 ${data.summary.total_matched} 条`
            : '零单消耗、止损倍数与高 ACOS 诊断'}
        </span>
        {data && !data.scope.in_engine_scope && (
          <span
            className="tag near"
            title={`引擎自动提案仅覆盖 ${data.scope.engine_scope_label}`}
          >
            {data.scope.portfolio
              ? '引擎范围外（仅审计，无决策提案）'
              : `全店含范围外组合（提案仅覆盖 ${data.scope.engine_scope_label}）`}
          </span>
        )}
        {loading && <span className="tag low">同步中…</span>}
      </h2>

      {/* 粒度 / 风险 / 排序 三组分段控制器 */}
      <div className="wa-controls">
        <div className="wa-ctrl-group">
          <span className="wa-ctrl-label">粒度</span>
          <div className="segmented" role="group" aria-label="审计粒度">
            {GRANULARITY_OPTS.map((o) => (
              <button
                key={o.key}
                type="button"
                className={granularity === o.key ? 'on' : ''}
                onClick={() => onGranularityChange(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div className="wa-ctrl-group">
          <span className="wa-ctrl-label">风险</span>
          <div className="segmented" role="group" aria-label="风险筛选">
            {RISK_OPTS.map((o) => (
              <button
                key={o.key}
                type="button"
                className={risk === o.key ? 'on' : ''}
                onClick={() => onRiskChange(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div className="wa-ctrl-group">
          <span className="wa-ctrl-label">排序</span>
          <div className="segmented" role="group" aria-label="排序口径">
            {SORT_OPTS.map((o) => (
              <button
                key={o.key}
                type="button"
                className={sort === o.key ? 'on' : ''}
                onClick={() => onSortChange(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4 个核心审计 KPI 卡 */}
      {summary && baseline && (
        <>
          <div className="kpi-grid wa-kpis">
            <div
              className="kpi"
              title="窗口内 orders = 0 的条目累计花费总和（不包含已出单词）"
            >
              <div className="k-label">零单总花费</div>
              <div className="k-value">
                {formatMetric(summary.zero_order_spend, { kind: 'money' })}
              </div>
              <div className="k-extra">
                零单 {formatMetric(summary.zero_order_count, { kind: 'int' })} 条 / 命中{' '}
                {formatMetric(summary.total_matched, { kind: 'int' })} 条
              </div>
            </div>

            <div
              className="kpi"
              title="所有零单条目超出单均允许花费（AOV × 目标 ACOS）的部分之和：∑ max(0, cost - unit_cost)"
            >
              <div className="k-label">超单均允许额</div>
              <div className="k-value">
                {formatMetric(summary.excess_above_unit_cost, { kind: 'money' })}
              </div>
              <div className="k-extra">
                单均允许 {formatMetric(baseline.unit_cost, { kind: 'money' })}（AOV{' '}
                {formatMetric(baseline.aov, { kind: 'money' })} ×{' '}
                {formatMetric(baseline.target_acos, { kind: 'pct', decimals: 0 })}）
              </div>
            </div>

            <div
              className={`kpi ${summary.stop_loss_count > 0 ? 'alert' : ''}`}
              title={`零单且累计花费达到 ${baseline.stop_loss_multiple}× 单均允许额（${formatMetric(baseline.stop_loss_threshold, { kind: 'money' })}）的条目数；高 ACOS 指有单但 ACOS > ${formatMetric(baseline.target_acos, { kind: 'pct', decimals: 0 })}`}
            >
              <div className="k-label">止损线达标</div>
              <div className="k-value">
                {formatMetric(summary.stop_loss_count, { kind: 'int' })} 条
              </div>
              <div className="k-extra">
                止损线 {formatMetric(baseline.stop_loss_threshold, { kind: 'money' })} · 高 ACOS{' '}
                {formatMetric(summary.high_acos_count, { kind: 'int' })} 条（
                {formatMetric(summary.high_acos_spend, { kind: 'money' })}）
              </div>
            </div>

            <div
              className="kpi"
              title="已关联台账有效 decision_log 记录的条目数 / 当前仍在冷却期内的条目数"
            >
              <div className="k-label">已入决策 / 冷却</div>
              <div className="k-value">
                {formatMetric(summary.in_decision_count, { kind: 'int' })} /{' '}
                {formatMetric(summary.cooldown_count, { kind: 'int' })}
              </div>
              <div className="k-extra">
                台账决策 {formatMetric(summary.in_decision_count, { kind: 'int' })} · 冷却锁定{' '}
                {formatMetric(summary.cooldown_count, { kind: 'int' })}
              </div>
            </div>
          </div>

          <div className="wa-baseline small muted">
            <span>
              基准口径：AOV {formatMetric(baseline.aov, { kind: 'money' })}（
              {aovSourceLabel(baseline.aov_source)}）
            </span>
            <span>
              目标 ACOS {formatMetric(baseline.target_acos, { kind: 'pct', decimals: 0 })}
            </span>
            <span>
              止损倍数 {baseline.stop_loss_multiple}×（
              {formatMetric(baseline.stop_loss_threshold, { kind: 'money' })}）
            </span>
            <span>
              基准 CVR {formatMetric(baseline.cvr_baseline, { kind: 'pct' })} · 80% 置信零单线{' '}
              {baseline.min_clicks_zero_order ?? '—'} 击
            </span>
          </div>
        </>
      )}

      {err && <div className="err">浪费审计读取失败：{err}</div>}
      {!err && !data && loading && <div className="note">正在加载浪费审计…</div>}

      {data && rootFilter && granularity !== 'root' && (
        <div className="wa-filter-banner row">
          <span className="small">
            已按词根筛选：<b className="mono">{rootFilter}</b>（当前展示 {filteredItems.length} /{' '}
            {allItems.length} 条）
          </span>
          <button type="button" className="btn copy-btn" onClick={onClearRootFilter}>
            清除筛选
          </button>
        </div>
      )}

      {data && data.status !== 'ok' && (
        <div className="note">{data.note || '当前筛选条件下暂无符合风险条件的记录。'}</div>
      )}

      {/* 词根聚合表 */}
      {data && granularity === 'root' && (
        roots.length === 0 ? (
          data.status === 'ok' ? (
            <div className="note">{data.note || '当前条件下暂无可聚合的词根。'}</div>
          ) : null
        ) : (
          <div className="wa-table-wrap">
            <table className="wa-table">
              <thead>
                <tr>
                  <th>词根</th>
                  <th className="num">词数</th>
                  <th className="num">零单词</th>
                  <th className="num">点击</th>
                  <th className="num">订单</th>
                  <th className="num">总花费</th>
                  <th className="num">零单花费</th>
                  <th className="num">花费占比</th>
                  <th className="num">ACOS</th>
                  <th>代表词</th>
                </tr>
              </thead>
              <tbody>
                {roots.map((r) => {
                  const isOpen = expandedRoot === r.root
                  const matchingTerms = allItems.filter((it) => matchesRootToken(it.label, r.root))
                  const drillGranularity: 'keyword' | 'search_term' =
                    (matchingTerms[0]?.granularity ?? data.items[0]?.granularity) === 'search_term'
                      ? 'search_term'
                      : 'keyword'
                  const drillLabel = drillGranularity === 'search_term' ? '搜索词' : '投放词'
                  return (
                    <Fragment key={`${r.ngram ?? 1}-${r.root}`}>
                      <tr
                        className={`wa-row${isOpen ? ' open' : ''}`}
                        onClick={() => setExpandedRoot(isOpen ? null : r.root)}
                      >
                        <td>
                          <div className="wa-term-cell">
                            <span className="wa-chevron">{isOpen ? '▾' : '▸'}</span>
                            <b>{r.root}</b>
                            {r.ngram != null && <span className="tag low">{r.ngram}-gram</span>}
                          </div>
                        </td>
                        <MetricCell value={r.term_count} kind="int" />
                        <MetricCell value={r.zero_order_term_count} kind="int" />
                        <MetricCell value={r.clicks} kind="int" />
                        <MetricCell value={r.orders} kind="int" />
                        <MetricCell value={r.cost} kind="money" />
                        <MetricCell value={r.zero_order_cost} kind="money" />
                        <MetricCell value={r.cost_share} kind="pct" decimals={1} />
                        <MetricCell
                          value={r.acos}
                          kind="acos"
                          orders={r.orders}
                          sales={r.sales}
                        />
                        <td>
                          <div className="wa-samples">
                            {(r.sample_terms || []).slice(0, 3).map((t) => (
                              <span key={t} className="tag low">
                                {t}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="wa-detail-row">
                          <td colSpan={10}>
                            <div className="wa-detail-box">
                              <div className="wa-detail-head row">
                                <span className="small">
                                  词根 <b>{r.root}</b> · 共 {r.term_count} 个词（零单{' '}
                                  {r.zero_order_term_count} 个）· 销售额{' '}
                                  {formatMetric(r.sales, { kind: 'money' })} · CVR{' '}
                                  {formatMetric(r.cvr, { kind: 'cvr', clicks: r.clicks })}
                                </span>
                                <div className="row wa-actions">
                                  <CopyButton text={r.root} label="复制词根" />
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() => onDrillRoot(r.root, drillGranularity)}
                                  >
                                    在{drillLabel}中筛选「{r.root}」
                                  </button>
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() => onAskChat(buildRootChatPrompt(r, data))}
                                  >
                                    问账分析
                                  </button>
                                </div>
                              </div>
                              {r.sample_terms.length > 0 && (
                                <div className="small muted">
                                  全部代表词：{r.sample_terms.join(' · ')}
                                </div>
                              )}
                              {matchingTerms.length > 0 && (
                                <table className="wa-subtable">
                                  <thead>
                                    <tr>
                                      <th>关联词</th>
                                      <th className="num">点击</th>
                                      <th className="num">订单</th>
                                      <th className="num">花费</th>
                                      <th className="num">ACOS</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {matchingTerms.slice(0, 8).map((mt) => (
                                      <tr key={mt.key}>
                                        <td>{mt.label}</td>
                                        <MetricCell value={mt.clicks} kind="int" />
                                        <MetricCell value={mt.orders} kind="int" />
                                        <MetricCell value={mt.cost} kind="money" />
                                        <MetricCell
                                          value={mt.acos}
                                          kind="acos"
                                          orders={mt.orders}
                                          sales={mt.sales}
                                        />
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* 投放词 / 搜索词 主表 + 行内展开明细 */}
      {data && granularity !== 'root' && (
        filteredItems.length === 0 ? (
          data.status === 'ok' ? (
            <div className="note">
              {rootFilter
                ? `当前列表里没有包含「${rootFilter}」的词，可点上方「清除筛选」。`
                : data.note || '当前条件下暂无匹配词。'}
            </div>
          ) : null
        ) : (
          <div className="wa-table-wrap">
            <table className="wa-table">
              <thead>
                <tr>
                  <th>词 / 风险标签</th>
                  <th className="num">点击</th>
                  <th className="num">订单</th>
                  <th className="num">花费</th>
                  <th className="num">销售额</th>
                  <th className="num">ACOS</th>
                  <th className="num">止损倍数</th>
                  <th>台账 / 动作</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const isOpen = expandedKey === item.key
                  const dec = item.decision
                  const decMeta = dec ? DECISION_STATUS[dec.status] || { label: dec.status, cls: 'low' } : null
                  const needClicks = item.min_clicks_needed ?? baseline?.min_clicks_zero_order ?? null
                  const clickPct =
                    needClicks && needClicks > 0
                      ? Math.min(100, Math.round((item.clicks / needClicks) * 100))
                      : 0
                  const copyText = buildCopyText(item)
                  const oDraft = dec ? overrideDraft[dec.decision_id] || '' : ''
                  const oStatus = dec ? overrideMsg[dec.decision_id] : undefined

                  return (
                    <Fragment key={item.key}>
                      <tr
                        className={`wa-row${isOpen ? ' open' : ''}`}
                        onClick={() => setExpandedKey(isOpen ? null : item.key)}
                      >
                        <td>
                          <div className="wa-term-cell">
                            <span className="wa-chevron">{isOpen ? '▾' : '▸'}</span>
                            <b>{item.label}</b>
                            {item.campaign_count > 1 && (
                              <span className="tag low">{item.campaign_count} 活动</span>
                            )}
                          </div>
                          <div className="wa-tags-row">
                            {(item.match_types || []).map((mt) => (
                              <span key={mt} className="tag low">
                                {mt}
                              </span>
                            ))}
                            {(item.risk_flags || []).map((rf) => {
                              const meta = RISK_TAG[rf] || { label: rf, cls: 'low' }
                              return (
                                <span key={rf} className={`tag ${meta.cls}`}>
                                  {meta.label}
                                </span>
                              )
                            })}
                            {item.cooldown_until && !item.risk_flags?.includes('cooldown') && (
                              <span className="tag low">冷却中</span>
                            )}
                          </div>
                        </td>
                        <MetricCell value={item.clicks} kind="int" />
                        <MetricCell value={item.orders} kind="int" />
                        <MetricCell value={item.cost} kind="money" />
                        <MetricCell value={item.sales} kind="money" />
                        <MetricCell
                          value={item.acos}
                          kind="acos"
                          orders={item.orders}
                          sales={item.sales}
                        />
                        <MetricCell
                          value={item.stop_loss_units}
                          kind="ratio"
                          sub={
                            item.excess_vs_unit != null && item.excess_vs_unit > 0
                              ? `超 ${formatMetric(item.excess_vs_unit, { kind: 'money' })}`
                              : undefined
                          }
                        />
                        <td>
                          {dec && decMeta ? (
                            <div className="wa-status-cell">
                              <span className={`tag ${decMeta.cls}`}>
                                {dec.rule_id} · {decMeta.label}
                              </span>
                              <span className="small muted mono">#{dec.decision_id}</span>
                            </div>
                          ) : item.suppressed_reasons.length > 0 ? (
                            <span className="tag low">
                              被拦 {item.suppressed_reasons.length} 项
                            </span>
                          ) : item.cooldown_until ? (
                            <span className="tag low">
                              冷却至 {item.cooldown_until.slice(0, 10)}
                            </span>
                          ) : !data.scope.in_engine_scope ? (
                            <span className="small muted">范围外</span>
                          ) : (
                            <span className="small muted">未入决策</span>
                          )}
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="wa-detail-row">
                          <td colSpan={8}>
                            <div className="wa-detail-box">
                              {/* 1. 单位指标与零单概率 / 点击进度 */}
                              <div className="wa-detail-metrics">
                                <span>
                                  CPC{' '}
                                  <MetricCell
                                    as="span"
                                    value={item.cpc}
                                    kind="cpc"
                                    clicks={item.clicks}
                                  />
                                </span>
                                <span>
                                  CVR{' '}
                                  <MetricCell
                                    as="span"
                                    value={item.cvr}
                                    kind="cvr"
                                    clicks={item.clicks}
                                  />
                                </span>
                                <span>
                                  CPA{' '}
                                  <MetricCell
                                    as="span"
                                    value={item.cpa}
                                    kind="cpa"
                                    orders={item.orders}
                                    sales={item.sales}
                                  />
                                </span>
                                <span>
                                  展现{' '}
                                  <MetricCell as="span" value={item.impressions} kind="int" />
                                </span>
                                {item.portfolios.length > 0 && (
                                  <span>组合：{item.portfolios.join(' / ')}</span>
                                )}
                                {item.cooldown_until && (
                                  <span>
                                    冷却至：{item.cooldown_until.slice(0, 16).replace('T', ' ')}
                                  </span>
                                )}
                              </div>

                              <div className="wa-progress-block">
                                <div className="row wa-progress-head">
                                  <span className="small">
                                    点击样本进度：
                                    <b className="mono">
                                      {item.clicks} / {needClicks ?? '—'}
                                    </b>{' '}
                                    击
                                  </span>
                                  {item.orders === 0 && item.zero_order_prob != null && (
                                    <span className="small muted">
                                      若按基准 CVR（
                                      {formatMetric(baseline?.cvr_baseline, { kind: 'pct' })}
                                      ），出 0 单概率{' '}
                                      <b className="mono">
                                        {formatMetric(item.zero_order_prob, {
                                          kind: 'pct',
                                          decimals: 1,
                                        })}
                                      </b>
                                    </span>
                                  )}
                                </div>
                                {needClicks != null && needClicks > 0 && (
                                  <div className="progress">
                                    <div
                                      className="progress-bar"
                                      style={{ width: `${clickPct}%` }}
                                    />
                                  </div>
                                )}
                              </div>

                              {/* 2. 跨活动拆分表 */}
                              {item.campaigns.length > 0 && (() => {
                                const hasBid = item.campaigns.some((c) => c.bid != null)
                                return (
                                <div className="wa-subtable-wrap">
                                  <div className="small muted wa-sub-title">
                                    跨活动明细（{item.campaigns.length} 个投放位置）
                                  </div>
                                  <table className="wa-subtable">
                                    <thead>
                                      <tr>
                                        <th>活动</th>
                                        <th>匹配</th>
                                        {hasBid && <th className="num">出价</th>}
                                        <th className="num">点击</th>
                                        <th className="num">订单</th>
                                        <th className="num">花费</th>
                                        <th className="num">销售额</th>
                                        <th className="num">CPC</th>
                                        <th className="num">ACOS</th>
                                        <th />
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {item.campaigns.map((cp, idx) => {
                                        const matchLabel =
                                          (cp.match_types && cp.match_types.length > 0
                                            ? cp.match_types.join(' / ')
                                            : cp.match_type) || '—'
                                        const cpcVal =
                                          cp.cpc != null
                                            ? cp.cpc
                                            : cp.clicks > 0
                                              ? cp.cost / cp.clicks
                                              : null
                                        return (
                                        <tr
                                          key={`${cp.campaign_id}-${cp.ad_group_id ?? ''}-${cp.keyword_id ?? idx}`}
                                        >
                                          <td>
                                            <span>{cp.campaign_name}</span>
                                            {cp.portfolio && (
                                              <span className="tag low tag-gap">{cp.portfolio}</span>
                                            )}
                                            {cp.in_engine_scope === false && (
                                              <span className="tag low tag-gap">范围外</span>
                                            )}
                                          </td>
                                          <td className="small muted">{matchLabel}</td>
                                          {hasBid && <MetricCell value={cp.bid} kind="money" />}
                                          <MetricCell value={cp.clicks} kind="int" />
                                          <MetricCell value={cp.orders} kind="int" />
                                          <MetricCell value={cp.cost} kind="money" />
                                          <MetricCell value={cp.sales} kind="money" />
                                          <MetricCell
                                            value={cpcVal}
                                            kind="cpc"
                                            clicks={cp.clicks}
                                          />
                                          <MetricCell
                                            value={cp.acos}
                                            kind="acos"
                                            orders={cp.orders}
                                            sales={cp.sales}
                                          />
                                          <td className="num">
                                            <CopyButton
                                              text={`${cp.campaign_name} | ${item.label}`}
                                              label="复制"
                                              title="复制该活动 + 词"
                                            />
                                          </td>
                                        </tr>
                                        )
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                                )
                              })()}

                              {/* 3. 被规则抑制的原因 */}
                              {item.suppressed_reasons.length > 0 && (
                                <div className="wa-suppressed">
                                  <div className="small muted wa-sub-title">规则保护闸门记录</div>
                                  {item.suppressed_reasons.map((sr, i) => (
                                    <div key={`${sr.rule_id}-${i}`} className="small wa-sup-item">
                                      <span className="tag">{sr.rule_id}</span>
                                      <b>{sr.reason}</b>
                                      {sr.note && <span className="muted"> · {sr.note}</span>}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* 4. 严格人工闸门操作区 */}
                              <div className="wa-gate-box">
                                {dec && (
                                  <div className="wa-dec-summary row">
                                    <span className="tag">
                                      决策 #{dec.decision_id} · {dec.rule_id}
                                    </span>
                                    <span className="small">
                                      {showValue(dec.current_value)} →{' '}
                                      <b>{showValue(dec.proposed_value)}</b>
                                    </span>
                                    {dec.ticket_id && (
                                      <span className="tag ok">执行单 {dec.ticket_id}</span>
                                    )}
                                    {dec.gate_reason && (
                                      <span className="small muted">{dec.gate_reason}</span>
                                    )}
                                  </div>
                                )}

                                {dec?.status === 'observing' && (
                                  <div className="inline-override">
                                    <div className="small muted">
                                      当前为「观察中」（证据尚未达到统计线）。如确认要现在处理，须写明理由并走强制批准：
                                    </div>
                                    <div className="row">
                                      <input
                                        type="text"
                                        placeholder="填写强制批准理由（至少 8 个字）"
                                        value={oDraft}
                                        onChange={(e) =>
                                          setOverrideDraft((prev) => ({
                                            ...prev,
                                            [dec.decision_id]: e.target.value,
                                          }))
                                        }
                                        className="wa-override-input"
                                      />
                                      <span className="small muted mono">
                                        {oDraft.trim().length}/8 字
                                      </span>
                                      <button
                                        type="button"
                                        className="btn primary"
                                        disabled={
                                          overrideBusy === dec.decision_id ||
                                          oDraft.trim().length < 8
                                        }
                                        onClick={() => handleOverride(dec.decision_id)}
                                      >
                                        {overrideBusy === dec.decision_id
                                          ? '提交中…'
                                          : '确认强制批准'}
                                      </button>
                                    </div>
                                    {oStatus && (
                                      <div className={oStatus.ok ? 'note' : 'err'}>
                                        {oStatus.text}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {dec && oStatus && dec.status !== 'observing' && (
                                  <div className={oStatus.ok ? 'note' : 'err'}>{oStatus.text}</div>
                                )}

                                <div className="row wa-actions">
                                  {dec?.status === 'proposed' && (
                                    <button
                                      type="button"
                                      className="btn primary"
                                      onClick={() => onFocusDecision(dec.decision_id)}
                                    >
                                      去审批台处理（#{dec.decision_id}）
                                    </button>
                                  )}
                                  {dec && dec.status !== 'proposed' && (
                                    <button
                                      type="button"
                                      className="btn"
                                      onClick={() => onFocusDecision(dec.decision_id)}
                                    >
                                      在审批台查看 #{dec.decision_id}
                                    </button>
                                  )}
                                  <CopyButton
                                    text={copyText}
                                    label="复制活动+词"
                                    title={`复制：${copyText}`}
                                  />
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() => onAskChat(buildChatPrompt(item, data))}
                                  >
                                    问账追问
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  )
}
