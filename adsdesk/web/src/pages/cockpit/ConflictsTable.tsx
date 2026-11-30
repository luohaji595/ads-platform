import MetricCell from '../../components/MetricCell'
import type { CampaignInConflict, CockpitSummary } from '../../lib/api'
import { fmtInt, fmtMoney, fmtPct } from '../../lib/charts'
import { isErr } from './shared'

export function ConflictsTable({ conflicts }: { conflicts: CockpitSummary['conflicts'] }) {
  const c = conflicts as any
  const err = isErr(c)

  return (
    <details className="disclosure">
      <summary>
        结构冲突（同词多活动）
        {(err || c.abnormal_count > 0) && <span className="disclosure-dot" />}
        <span className="disclosure-sub">
          {err ? '读取失败' : `${c.conflict_count} 组 · 异常 ${c.abnormal_count} 个`}
        </span>
      </summary>
      <div className="drawer-box">
        {err ? (
          <div className="err">{c.error}</div>
        ) : (c.conflicts || []).length === 0 ? (
          <div className="note">没有同词多活动。</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>关键词 / 活动</th>
                <th>最紧位次</th>
                <th className="num">该位次点击</th>
                <th className="num">该位次 CPC</th>
                <th className="num">当日 bid × 溢价</th>
                <th className="num">占该位次上限</th>
                <th>判定</th>
              </tr>
            </thead>
            <tbody>
              {(c.conflicts || []).map((g: any) =>
                (g.campaigns || []).map((cp: CampaignInConflict, i: number) => (
                  <tr key={`${g.keyword_text}-${cp.campaign_id}`}>
                    <td>
                      {i === 0 ? <b>{g.keyword_text}</b> : ''}
                      <div className="small muted">{cp.campaign_name}</div>
                      <div className="small muted">
                        全位次均价{' '}
                        {cp.cpc_all_placements == null
                          ? '—'
                          : `$${cp.cpc_all_placements.toFixed(2)}`}
                        {' · '}
                        {fmtInt(cp.clicks)} 击 / {fmtInt(cp.orders)} 单 / {fmtMoney(cp.cost)}
                      </div>
                    </td>
                    <td>
                      {cp.tightest ? (
                        <>
                          <div className="small">{cp.tightest.placement.replace(' on-Amazon', '')}</div>
                          <div className="small muted">{cp.tightest.report_date}</div>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <MetricCell value={cp.tightest?.clicks} kind="int" />
                    <MetricCell value={cp.tightest?.cpc} kind="money" />
                    <td className="num">
                      {cp.tightest ? (
                        <>
                          ${cp.tightest.bid.toFixed(2)} × {cp.tightest.bid_adjustment}%
                          <span className="small muted"> = ${cp.tightest.cap.toFixed(2)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num">{cp.tightest ? fmtPct(cp.tightest.ratio) : '—'}</td>
                    <td>
                      <span className={`tag ${cp.flag || 'unknown'}`}>
                        {cp.flag === 'mismatch'
                          ? '配置对不上'
                          : cp.flag === 'near'
                            ? '接近上限'
                            : cp.flag === 'unknown'
                              ? '无可判数据'
                              : '正常'}
                      </span>
                      {cp.config_changed && <div className="small muted">窗口内改过配置</div>}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
        <div className="spacer" />
        <div className="note">
          按逐日最紧位次测算点击成本与出价上限；「配置对不上」指实际扣费高于当日配置上限，建议核查当日记录。
        </div>
      </div>
    </details>
  )
}
