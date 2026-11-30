import type { CockpitSummary } from '../../lib/api'
import { isErr } from './shared'

const VERDICT_LABEL: Record<string, string> = {
  improved: '变好',
  worsened: '变差',
  flat: '看不出方向',
  insufficient: '证据不够',
  no_data: '还没数据',
}

const LEVEL_LABEL: Record<string, string> = {
  strong: '强',
  medium: '中',
  weak: '弱',
}

const LEVEL_TAG: Record<string, string> = {
  strong: 'high',
  medium: 'medium',
  weak: 'low',
}

const VERDICT_TAG: Record<string, string> = {
  improved: 'ok',
  worsened: 'over',
}

export function AttributionSection({
  attribution,
}: {
  attribution: CockpitSummary['attribution']
}) {
  const a = attribution as any
  const err = isErr(a)

  return (
    <details className="disclosure">
      <summary>
        归因窗追踪
        {(err || a.due_count > 0) && <span className="disclosure-dot" />}
        <span className="disclosure-sub">
          {err
            ? '读取失败'
            : `跟踪中 ${a.open_count} 条 · 已到期 ${a.due_count} 条 · 已回填 ${a.filled_count ?? (a.filled || []).length} 条`}
        </span>
      </summary>
      <div className="drawer-box">
        {err ? (
          <div className="err">{a.error}</div>
        ) : (a.open || []).length === 0 ? (
          <div className="note">没有正在跟踪的动作。标「已改」后将自动进入归因观察期。</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>对象</th>
                <th>动作</th>
                <th>改于</th>
                <th>窗末</th>
                <th>可结算</th>
                <th className="num">距结算</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {(a.open || []).map((d: any) => (
                <tr key={d.decision_id}>
                  <td>{d.entity_label}</td>
                  <td className="small">{d.action_type}</td>
                  <td className="small muted">{(d.executed_at || '').slice(0, 16)}</td>
                  <td className="small muted">{(d.attribution_due_at || '').slice(0, 16)}</td>
                  <td className="small muted">{(d.settle_at || '—').slice(0, 16)}</td>
                  <td className="num">{d.days_left ?? '—'}</td>
                  <td>
                    <span className={`tag ${d.overdue ? 'over' : 'ok'}`}>
                      {d.overdue
                        ? d.seen_7d
                          ? '该看 14 天终局'
                          : '该回填 7 天'
                        : d.seen_7d
                          ? '7 天已看，等终局'
                          : '观察中'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {!err && (a.filled || []).length > 0 && (
          <>
            <div className="small muted section-subhead">
              已回填 {a.filled_count ?? (a.filled || []).length} 条（相对全店基准的执行前后对比）
            </div>
            <table>
              <thead>
                <tr>
                  <th>对象</th>
                  <th>动作</th>
                  <th>回填于</th>
                  <th>判定</th>
                  <th>证据</th>
                  <th>一句话</th>
                </tr>
              </thead>
              <tbody>
                {(a.filled || []).map((d: any) => {
                  const o = d.outcome_14d || d.outcome_7d || {}
                  const v = o.verdict || 'no_data'
                  return (
                    <tr key={d.decision_id}>
                      <td>{d.entity_label}</td>
                      <td className="small">{d.action_type}</td>
                      <td className="small muted">{(d.outcome_filled_at || '').slice(0, 16)}</td>
                      <td>
                        <span className={`tag ${VERDICT_TAG[v] || ''}`}>
                          {VERDICT_LABEL[v] || v}
                        </span>
                      </td>
                      <td>
                        {o.evidence_level ? (
                          <span className={`tag ${LEVEL_TAG[o.evidence_level] || 'low'}`}>
                            {LEVEL_LABEL[o.evidence_level] || o.evidence_level}
                          </span>
                        ) : (
                          <span className="small muted">—</span>
                        )}
                      </td>
                      <td className="small">{o.why || o.basis || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
    </details>
  )
}
