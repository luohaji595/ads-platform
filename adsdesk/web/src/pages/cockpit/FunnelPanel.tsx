import { formatMetric } from '../../components/MetricCell'
import type { CockpitSummary } from '../../lib/api'
import { Line, fmtInt, fmtMoney, fmtPct } from '../../lib/charts'
import { isErr, shortDate } from './shared'

const W = 720
const MINI_W = 360
const MINI_H = 84

export type FunnelPanelProps = {
  funnel: CockpitSummary['funnel']
  attribution: CockpitSummary['attribution']
  portfolio: string | null
  immatureDays?: number
}

/** 首屏 7 个 KPI 卡片 + 账户漏斗三张 SVG 折线图。 */
export function FunnelPanel({
  funnel,
  attribution,
  portfolio,
  immatureDays = 2,
}: FunnelPanelProps) {
  const f = funnel as any
  const a = attribution as any
  const funnelErr = isErr(f)
  const attrErr = isErr(a)

  const series = funnelErr ? [] : f.series || []
  const dates = series.map((s: any) => s.date)
  const costs = series.map((s: any) => s.cost)
  const acoss = series.map((s: any) => s.acos)
  const cvrs = series.map((s: any) => s.cvr)

  const cost = !funnelErr ? Number(f.totals?.cost ?? 0) : 0
  const sales = !funnelErr ? Number(f.totals?.sales ?? 0) : 0
  const orders = !funnelErr ? Number(f.totals?.orders ?? 0) : 0
  const roas = cost > 0 ? sales / cost : null
  const acosDisplay = funnelErr
    ? '—'
    : formatMetric(f.totals?.acos, { kind: 'acos', orders, sales })
  const acosVal = !funnelErr && orders > 0 && sales > 0 ? f.totals?.acos : null

  return (
    <>
      {!funnelErr && (
        <div className="kpi-grid">
          <div className="kpi">
            <div className="k-label">花费</div>
            <div className="k-value">{fmtMoney(f.totals?.cost)}</div>
            <div className="k-extra nowrap" title={`${f.window?.start} ~ ${f.window?.end}`}>
              {shortDate(f.window?.start)} ~ {shortDate(f.window?.end)}
            </div>
          </div>
          <div className="kpi">
            <div className="k-label">销售额</div>
            <div className="k-value">{fmtMoney(f.totals?.sales)}</div>
            <div className="k-extra">{fmtInt(f.totals?.orders)} 单</div>
          </div>
          <div className={`kpi ${acosVal != null && acosVal > 0.35 ? 'alert' : ''}`}>
            <div className="k-label">ACOS</div>
            <div className="k-value">{acosDisplay}</div>
            <div className="k-extra">
              {acosVal == null ? '暂无成交' : acosVal > 0.35 ? '高于 35%' : '在目标内'}
            </div>
          </div>
          <div className="kpi">
            <div className="k-label">ROAS</div>
            <div className="k-value">{roas == null ? '—' : `${roas.toFixed(2)}×`}</div>
            <div className="k-extra">每花 1 元回流</div>
          </div>
          <div className="kpi">
            <div className="k-label">CVR</div>
            <div className="k-value">{fmtPct(f.totals?.cvr)}</div>
            <div className="k-extra">{fmtInt(f.totals?.clicks)} 次点击</div>
          </div>
          <div className="kpi">
            <div className="k-label">CPC</div>
            <div className="k-value">
              {f.totals?.cpc == null ? '—' : `$${Number(f.totals.cpc).toFixed(2)}`}
            </div>
            <div className="k-extra">每次点击成本</div>
          </div>
          <div className="kpi">
            <div className="k-label">待处理</div>
            <div className="k-value">{attrErr ? '—' : a.open_count}</div>
            <div className="k-extra">条归因观察中</div>
          </div>
        </div>
      )}

      <div className="card">
        <h2>
          账户漏斗趋势
          <span className="sub">
            {portfolio ? `${portfolio} · ` : '全店 · '}
            {funnelErr ? '取不到' : `${f.window?.start} ~ ${f.window?.end}`}
          </span>
        </h2>
        {funnelErr ? (
          <div className="err">{f.error}</div>
        ) : (
          <>
            <div className="small muted">
              每日花费
              {dates.length > immatureDays && (
                <span className="muted"> · 右侧灰区为近 {immatureDays} 天未结算数据</span>
              )}
            </div>
            <div className="chart-scroll">
              <svg className="chart" viewBox={`0 0 ${W} 70`}>
                <Line
                  values={costs}
                  width={W}
                  height={70}
                  color="var(--chart-1)"
                  labels={dates}
                  format={fmtMoney}
                  immature={immatureDays}
                />
              </svg>
            </div>
            <div className="mini-grid">
              <div>
                <div className="small muted">每日 ACOS</div>
                <div className="chart-scroll mini">
                  <svg className="chart" viewBox={`0 0 ${MINI_W} ${MINI_H}`}>
                    <Line
                      values={acoss}
                      width={MINI_W}
                      height={MINI_H}
                      color="var(--chart-2)"
                      labels={dates}
                      format={(v) => fmtPct(v)}
                      immature={immatureDays}
                    />
                  </svg>
                </div>
              </div>
              <div>
                <div className="small muted">每日 CVR</div>
                <div className="chart-scroll mini">
                  <svg className="chart" viewBox={`0 0 ${MINI_W} ${MINI_H}`}>
                    <Line
                      values={cvrs}
                      width={MINI_W}
                      height={MINI_H}
                      color="var(--chart-3)"
                      labels={dates}
                      format={(v) => fmtPct(v)}
                      immature={immatureDays}
                    />
                  </svg>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  )
}
