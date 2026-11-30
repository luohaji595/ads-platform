import MetricCell from '../../components/MetricCell'
import type { CockpitSummary, MarketAbaRow, MarketDailyRow, MarketMove } from '../../lib/api'
import { fmtInt, fmtMoney } from '../../lib/charts'
import { isErr } from './shared'

function fmtMove(field: string, v: string | number | null | undefined): string {
  if (v == null || v === '') return '—'
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return String(v)
  if (field === 'price' || field === 'list_price' || field === 'coupon') return `$${n.toFixed(2)}`
  if (field === 'star_rating') return n.toFixed(1)
  return n.toLocaleString('en-US')
}

function fmtDelta(field: string, d: number | null, moveType: string): string {
  if (d == null) return '—'
  const sign = d > 0 ? '+' : ''
  if (moveType === 'rank' || field === 'rank_gain') return `${sign}${d} 名`
  if (field === 'price' || field === 'list_price' || field === 'coupon') {
    return `${sign}${d.toFixed(2)}`
  }
  return `${sign}${d.toLocaleString('en-US')}`
}

function rankMove(v: number | null | undefined): string {
  if (v == null) return '—'
  if (v === 0) return '0'
  return v > 0 ? `↑${v}` : `↓${Math.abs(v)}`
}

export function MarketSection({ market }: { market: CockpitSummary['market'] }) {
  const m = market as any
  const err = isErr(m)

  return (
    <details className="disclosure">
      <summary>
        外部市场变动
        {err && <span className="disclosure-dot" />}
        <span className="disclosure-sub">
          {err
            ? '读取失败'
            : m.status === 'connected'
              ? `监测变动 ${(m.watched || []).length} 条 · 自家搜索词 ${m.aba_total ?? (m.aba || []).length} 个`
              : m.note || '暂未接入外部市场数据'}
        </span>
      </summary>
      <div className="drawer-box">
        {err ? (
          <div className="err">{m.error}</div>
        ) : m.status !== 'connected' ? (
          <div className="note">{m.note || '还没接外部市场数据。'}</div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>对象</th>
                  <th>动作</th>
                  <th className="num">数值变化</th>
                  <th>观测</th>
                </tr>
              </thead>
              <tbody>
                {(m.watched || []).map((w: MarketMove, i: number) => (
                  <tr key={`${w.kind}-${w.subject}-${w.field}-${w.observed_at}-${i}`}>
                    <td>
                      <b>{w.subject}</b>
                      <div className="small muted">
                        {w.kind === 'competitor' ? '竞品' : 'ABA'}
                        {w.label ? ` · ${w.label}` : ''}
                      </div>
                    </td>
                    <td>
                      <span className="tag">{w.move_label}</span>
                      <div className="small muted">{w.field_label}</div>
                    </td>
                    <td className="num">
                      {fmtMove(w.field, w.old_value)} → <b>{fmtMove(w.field, w.new_value)}</b>
                      <div className="small muted">
                        {fmtDelta(w.field, w.delta, w.move_type)}
                        {w.rel_pct != null ? ` · 占当前名次 ${w.rel_pct}%` : ''}
                      </div>
                    </td>
                    <td>
                      <div className="small">{w.observed_date || '—'}</div>
                      {w.note ? <div className="small muted">{w.note}</div> : null}
                    </td>
                  </tr>
                ))}
                {(m.watched || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted small">
                      近两日竞品与搜索词名次暂无显著变动。
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>

            {(m.aba || []).length > 0 ? (
              <>
                <div className="small muted section-subhead">
                  自家搜索词的 ABA 名次（{m.latest_week || '—'}）· 前 {(m.aba || []).length} / 共{' '}
                  {m.aba_total ?? (m.aba || []).length} 个词
                </div>
                <table>
                  <thead>
                    <tr>
                      <th className="num">ABA 名次</th>
                      <th>搜索词</th>
                      <th className="num">周变动</th>
                      <th className="num">月搜索量</th>
                      <th className="num">点击占比</th>
                      <th className="num">Top3 品牌</th>
                      <th className="num">建议竞价</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(m.aba || []).map((a: MarketAbaRow) => (
                      <tr key={`${a.week}-${a.term}`}>
                        <MetricCell value={a.rank} kind="int" />
                        <td>
                          <b>{a.term}</b>
                          {a.term_cn ? <div className="small muted">{a.term_cn}</div> : null}
                        </td>
                        <td className="num">{rankMove(a.rank_gain)}</td>
                        <MetricCell value={a.search_volume} kind="int" />
                        <MetricCell value={a.click_share} kind="pct_raw" decimals={1} />
                        <MetricCell value={a.top3_brand_share} kind="pct_raw" decimals={1} />
                        <MetricCell value={a.cpc_bid} kind="money" />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}

            {(m.markets || []).length > 0 ? (
              <div className="small muted section-foot">
                最近行情：
                {(m.markets || [])
                  .slice(0, 4)
                  .map((k: MarketDailyRow) => {
                    const bits: string[] = []
                    if (k.avg_price != null) bits.push(`均价 ${fmtMoney(k.avg_price)}`)
                    if (k.price != null) bits.push(`售价 ${fmtMoney(k.price)}`)
                    if (k.top3_brand_share != null) {
                      bits.push(`Top3 品牌 ${k.top3_brand_share.toFixed(1)}%`)
                    }
                    if (k.subcategory_rank != null) bits.push(`子类第 ${k.subcategory_rank} 名`)
                    if (k.top100_sales_volume != null) {
                      bits.push(`Top100 月销 ${fmtInt(k.top100_sales_volume)}`)
                    }
                    return `${k.subject_name || k.subject_id}（${k.report_date}）${bits.join(' · ')}`
                  })
                  .join('；')}
              </div>
            ) : null}
          </>
        )}
      </div>
    </details>
  )
}
