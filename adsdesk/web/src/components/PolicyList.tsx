import { useCallback, useEffect, useState } from 'react'
import {
  activatePolicy,
  getPolicyActive,
  getPolicyPending,
  rejectPolicy,
  type PolicyRow,
} from '../lib/api'

export type PolicyListProps = {
  /** App 轮询递增信号：页面常驻挂载时靠它刷新策略列表 */
  signal?: number
  /** 'pending' = 待认领提案；'active' = 当前已生效规矩（含已过期单独列出） */
  mode?: 'pending' | 'active'
  /** 为空时直接隐藏整张卡（今日一键台默认只在有待认领策略时浮出） */
  hideWhenEmpty?: boolean
  /** 认领或驳回成功后的回调 */
  onChanged?: () => void
  title?: string
  subtitle?: string
}

function PolicyMetaRow({ r, isExpired = false }: { r: PolicyRow; isExpired?: boolean }) {
  const expText = r.expires_at ? r.expires_at.slice(0, 10) : null
  return (
    <div className={`policy-item${isExpired ? ' expired' : ''}`}>
      <div className="row">
        <b>{r.type_label}</b>
        <span className="tag">{r.object_id}</span>
        {r.scope && r.scope !== 'keyword' && <span className="tag low">{r.scope}</span>}
        {r.decision_id != null && <span className="tag">来自决策 #{r.decision_id}</span>}
        {isExpired ? (
          <span className="tag over">已过期{expText ? ` ${expText}` : ''}</span>
        ) : (
          r.status === 'active' && (
            <span className="tag ok">{expText ? `有效至 ${expText}` : '长期有效'}</span>
          )
        )}
      </div>
      {r.evidence_text && <div className="small muted policy-evidence">{r.evidence_text}</div>}
      <div className="small muted">
        来源 {r.source}
        {r.reviewed_at ? ` · 认领于 ${r.reviewed_at.slice(0, 10)}` : ''}
      </div>
    </div>
  )
}

/**
 * 策略列表（可复用组件）：
 * - mode='pending'：归因实测有效才提案，人点「认领」后才会写库生效。
 * - mode='active'：展示当前生效中的规矩，并把已过期条目单独列在下方。
 */
export function PolicyList({
  signal,
  mode = 'pending',
  hideWhenEmpty = false,
  onChanged,
  title,
  subtitle,
}: PolicyListProps) {
  const [rows, setRows] = useState<PolicyRow[] | null>(null)
  const [expired, setExpired] = useState<PolicyRow[]>([])
  const [note, setNote] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const resolvedTitle = title ?? (mode === 'active' ? '当前生效规矩' : '待认领的策略')
  const resolvedSubtitle =
    subtitle ??
    (mode === 'active'
      ? '已认领生效 · 引擎下次运行按这些规矩行事'
      : '归因实测有效才提案 · 认领后下次自动按此执行')

  const load = useCallback(() => {
    setErr(null)
    const req = mode === 'active' ? getPolicyActive() : getPolicyPending()
    req
      .then((r) => {
        setRows(r.policies)
        setExpired(r.expired ?? [])
        setNote(r.note)
      })
      .catch((e: unknown) => setErr(String((e as Error)?.message || e)))
  }, [mode])

  useEffect(() => {
    load()
  }, [load, signal])

  async function act(id: number, kind: 'activate' | 'reject') {
    setBusy(id)
    setMsg(null)
    try {
      if (kind === 'activate') await activatePolicy(id)
      else await rejectPolicy(id)
      setMsg(`策略 #${id} 已${kind === 'activate' ? '认领生效' : '驳回'}`)
      load()
      onChanged?.()
    } catch (e: unknown) {
      setMsg(`#${id} 失败：${String((e as Error)?.message || e)}`)
    } finally {
      setBusy(null)
    }
  }

  if (hideWhenEmpty && !err && rows && rows.length === 0 && expired.length === 0 && !msg) {
    return null
  }

  return (
    <div className="card">
      <h2>
        {resolvedTitle}
        <span className="sub">{resolvedSubtitle}</span>
      </h2>
      {err && <div className="err">读不到策略：{err}</div>}
      {!err && !rows && <div className="note">读取中…</div>}
      {rows && rows.length === 0 && (
        <div className="note">
          {note || (mode === 'active' ? '暂无生效中的策略。' : '暂无待认领的策略。')}
        </div>
      )}
      {rows &&
        rows.map((r) =>
          mode === 'active' ? (
            <PolicyMetaRow key={r.policy_id} r={r} />
          ) : (
            <div key={r.policy_id} className="policy-item">
              <PolicyMetaRow r={r} />
              <div className="row policy-actions">
                <button
                  className="btn primary"
                  disabled={busy === r.policy_id}
                  onClick={() => act(r.policy_id, 'activate')}
                >
                  认领（以后按这个来）
                </button>
                <button
                  className="btn"
                  disabled={busy === r.policy_id}
                  onClick={() => act(r.policy_id, 'reject')}
                >
                  驳回
                </button>
              </div>
            </div>
          ),
        )}
      {mode === 'active' && expired.length > 0 && (
        <div className="policy-expired-section">
          <div className="small muted policy-expired-head">
            已过期规矩（{expired.length} 条，引擎不再按其执行，保留台账留痕）
          </div>
          {expired.map((r) => (
            <PolicyMetaRow key={`exp-${r.policy_id}`} r={r} isExpired />
          ))}
        </div>
      )}
      {msg && <div className="note policy-msg">{msg}</div>}
    </div>
  )
}

export default PolicyList
