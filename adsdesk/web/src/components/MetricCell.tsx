import type { ReactNode } from 'react'

export type MetricKind =
  | 'money'
  | 'pct'
  | 'pct_raw'
  | 'int'
  | 'ratio'
  | 'acos'
  | 'cpa'
  | 'cpc'
  | 'cvr'

export type FormatMetricOptions = {
  kind: MetricKind
  decimals?: number
  orders?: number | null
  sales?: number | null
  clicks?: number | null
  suffix?: string
}

/**
 * 统一指标格式化（严格遵守 I5：缺失/分母为 0 一律返回 '—'）。
 * 零单 / 零销售的 ACOS 强制返回 '—'，绝不显示 '0.00%'。
 */
export function formatMetric(
  value: number | null | undefined,
  opts: FormatMetricOptions,
): string {
  if (value == null || !Number.isFinite(value)) return '—'
  const { kind, decimals, orders, sales, clicks, suffix = '' } = opts

  if (kind === 'acos') {
    if ((orders != null && orders <= 0) || (sales != null && sales <= 0)) return '—'
    if (orders == null && sales == null && value === 0) return '—'
    return `${(value * 100).toFixed(decimals ?? 2)}%${suffix}`
  }

  if (kind === 'cpa') {
    if ((orders != null && orders <= 0) || (sales != null && sales <= 0)) return '—'
    return `$${value.toFixed(decimals ?? 2)}${suffix}`
  }

  if (kind === 'cpc') {
    if (clicks != null && clicks <= 0) return '—'
    return `$${value.toFixed(decimals ?? 2)}${suffix}`
  }

  if (kind === 'cvr') {
    if (clicks != null && clicks <= 0) return '—'
    return `${(value * 100).toFixed(decimals ?? 2)}%${suffix}`
  }

  if (kind === 'money') return `$${value.toFixed(decimals ?? 2)}${suffix}`
  if (kind === 'pct') return `${(value * 100).toFixed(decimals ?? 2)}%${suffix}`
  if (kind === 'pct_raw') return `${value.toFixed(decimals ?? 1)}%${suffix}`
  if (kind === 'int') return `${Math.round(value).toLocaleString('en-US')}${suffix}`
  if (kind === 'ratio') return `${value.toFixed(decimals ?? 2)}×${suffix}`
  return `${value}${suffix}`
}

export type MetricCellProps = FormatMetricOptions & {
  value: number | null | undefined
  className?: string
  title?: string
  sub?: ReactNode
  as?: 'td' | 'span'
}

/** 等宽数字单元格：所有 null 或零单 ACOS 严格显示 '—'。 */
export function MetricCell({
  value,
  kind,
  decimals,
  orders,
  sales,
  clicks,
  suffix,
  className = '',
  title,
  sub,
  as = 'td',
}: MetricCellProps) {
  const formatted = formatMetric(value, { kind, decimals, orders, sales, clicks, suffix })
  const isDash = formatted === '—'

  if (as === 'span') {
    return (
      <span
        className={`mono${isDash ? ' muted' : ''}${className ? ` ${className}` : ''}`}
        title={title}
      >
        {formatted}
        {sub ? <span className="small muted"> {sub}</span> : null}
      </span>
    )
  }

  return (
    <td
      className={`num${isDash ? ' muted' : ''}${className ? ` ${className}` : ''}`}
      title={title}
    >
      {formatted}
      {sub ? <div className="small muted">{sub}</div> : null}
    </td>
  )
}

export default MetricCell
