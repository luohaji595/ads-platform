import type { CockpitSummary } from '../../lib/api'
import { BarRow, IntervalBar, fmtMoney } from '../../lib/charts'
import { isErr } from './shared'

const W = 720

export function PortfoliosSection({
  portfolios,
}: {
  portfolios: CockpitSummary['portfolios']
}) {
  const p = portfolios as any
  const err = isErr(p)
  const list = err ? [] : p.portfolios || []
  const pfMax = Math.max(0.0001, ...list.map((x: any) => x.cvr_hi || 0))

  return (
    <details className="disclosure">
      <summary>
        投放组合对比
        {err && <span className="disclosure-dot" />}
        <span className="disclosure-sub">
          {err ? '读取失败' : `${list.length} 个组合 · 点估计与 95% 区间（不重叠才算真实差异）`}
        </span>
      </summary>
      <div className="drawer-box">
        {err ? (
          <div className="err">{p.error}</div>
        ) : (
          <div className="chart-scroll">
            <svg className="chart" viewBox={`0 0 ${W} ${list.length * 24 + 8}`}>
              {list.map((x: any, i: number) => (
                <g key={x.name} transform={`translate(0, ${i * 24 + 2})`}>
                  <IntervalBar
                    label={x.name}
                    lo={x.cvr_lo}
                    hi={x.cvr_hi}
                    point={x.cvr}
                    max={pfMax}
                    width={W}
                  />
                </g>
              ))}
            </svg>
          </div>
        )}
      </div>
    </details>
  )
}

export function KeywordsSection({ keywords }: { keywords: CockpitSummary['keywords'] }) {
  const k = keywords as any
  const err = isErr(k)
  const list = err ? [] : k.keywords || []
  const kwMax = Math.max(0.0001, ...list.map((x: any) => x.cost || 0))

  return (
    <details className="disclosure">
      <summary>
        关键词词族排行
        {err && <span className="disclosure-dot" />}
        <span className="disclosure-sub">
          {err ? '读取失败' : `${list.length} 个词族 · 按花费排序`}
        </span>
      </summary>
      <div className="drawer-box">
        {err ? (
          <div className="err">{k.error}</div>
        ) : (
          <div className="chart-scroll">
            <svg className="chart" viewBox={`0 0 ${W} ${list.length * 22 + 8}`}>
              {list.map((x: any, i: number) => (
                <g key={x.keyword_text} transform={`translate(0, ${i * 22 + 2})`}>
                  <BarRow
                    label={x.keyword_text}
                    value={x.cost}
                    max={kwMax}
                    width={W}
                    right={`${fmtMoney(x.cost)} / ${x.orders} 单`}
                  />
                </g>
              ))}
            </svg>
          </div>
        )}
      </div>
    </details>
  )
}
