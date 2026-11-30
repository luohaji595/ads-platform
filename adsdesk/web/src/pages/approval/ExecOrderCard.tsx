/** 执行单：把批过的动作压成一张「照着抄」的清单，支持一键复制与逐条标已改。 */
import CopyButton from '../../components/CopyButton'
import type { Decision } from '../../lib/api'
import { showValue } from './shared'

export function ExecOrderCard({
  approved,
  order,
  decisions,
  busy,
  readOnly = false,
  msg,
  orderErr,
  onMakeOrder,
  onExecuted,
}: {
  approved: Decision[]
  order: any
  decisions: Decision[]
  busy: boolean
  readOnly?: boolean
  msg: string | null
  orderErr?: string | null
  onMakeOrder: (all: Decision[]) => void
  onExecuted: (d: Decision, target?: string | number | null) => void
}) {
  const pendingSubmitCount = approved.filter((d) => d.status !== 'approved').length

  const plain = approved
    .map(
      (d, i) =>
        `${i + 1}. ${d.entity_label}：${showValue(d.current_value)} → ${showValue(d.proposed_value)}`,
    )
    .join('\n')

  return (
    <div className="card">
      <h2>
        执行单
        <span className="sub">改后台时照着抄</span>
      </h2>
      {approved.length === 0 && !order && !orderErr && (
        <div className="note">还没有批的动作。</div>
      )}
      {orderErr && (
        <div className="note" style={{ marginBottom: 6 }}>
          执行单没拉回来（{orderErr}）
          <button className="btn copy-btn" style={{ marginLeft: 8 }} onClick={() => window.location.reload()}>
            刷新
          </button>
        </div>
      )}
      {approved.length > 0 && (
        <>
          <div className="small muted" style={{ marginBottom: 6 }}>
            {approved.length} 条
            {pendingSubmitCount > 0 ? `（含 ${pendingSubmitCount} 条未提交，点建单将自动提交）` : ''}
          </div>
          {approved.map((d) => (
            <div key={d.decision_id} className="small" style={{ padding: '3px 0' }}>
              {d.entity_label}：{showValue(d.current_value)} → <b>{showValue(d.proposed_value)}</b>
            </div>
          ))}
          <div className="spacer" />
          <div className="row">
            <button
              className="btn primary"
              disabled={busy || readOnly}
              title={readOnly ? '历史奏折仅只读查看' : undefined}
              onClick={() => onMakeOrder(approved)}
            >
              {pendingSubmitCount > 0 ? '提交并生成执行单' : '生成执行单'}
            </button>
            <CopyButton text={plain} label="复制清单" title="复制成纯文本" />
          </div>
        </>
      )}
      {order && (
        <div style={{ marginTop: approved.length > 0 ? 10 : 0 }}>
          <div className="small muted">执行单 {order.order?.ticket_id}</div>
          {(() => {
            const items: any[] = order.items || []
            const done = items.filter((it) => it.executed_at).length
            const pct = items.length ? Math.round((done / items.length) * 100) : 0
            return (
              <div style={{ margin: '6px 0 2px' }}>
                <div className="progress">
                  <div className="progress-bar" style={{ width: `${pct}%` }} />
                </div>
                <div className="small muted">
                  已改 {done}/{items.length}
                  {done === items.length && items.length > 0 ? ' · 这张单做完了' : ''}
                </div>
              </div>
            )
          })()}
          {(order.items || []).map((it: any) => {
            const dec = decisions.find((x) => x.decision_id === it.decision_id)
            const canMark = dec ? dec.status === 'approved' : true
            const lineText = `${it.campaign_name || it.entity_label}：${it.current_value ?? '—'} → ${it.target_value ?? '—'}`
            return (
              <div
                key={it.item_id}
                className="small"
                style={{ padding: '4px 0', borderTop: '1px solid var(--line)' }}
              >
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ flex: 1 }}>
                    {it.campaign_name || it.entity_label}：{it.current_value ?? '—'} →{' '}
                    <b>{it.target_value ?? '—'}</b>
                  </span>
                  <CopyButton text={lineText} label="复制" title="只复制这一条" />
                </div>
                <div className="row" style={{ marginTop: 4 }}>
                  {it.executed_at ? (
                    <span className="tag ok">已改 {it.executed_at.slice(0, 10)}</span>
                  ) : canMark ? (
                    <button
                      className="btn primary"
                      disabled={busy || readOnly}
                      title={readOnly ? '历史奏折仅只读查看' : undefined}
                      onClick={() => onExecuted(dec ?? (it as any), it.target_value)}
                    >
                      已改
                    </button>
                  ) : (
                    <span className="small muted">
                      {dec
                        ? `当前状态「${dec.status ?? 'proposed'}」，需先批才能标已改`
                        : '这条决策已不在账本里'}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {msg && (
        <div className="note" style={{ marginTop: 8 }}>
          {msg}
        </div>
      )}
    </div>
  )
}
