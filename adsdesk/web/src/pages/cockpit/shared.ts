export function isErr(x: unknown): x is { error: string } {
  return Boolean(x && typeof x === 'object' && typeof (x as { error?: unknown }).error === 'string')
}

export function shortDate(d: string | null | undefined): string {
  if (!d) return '—'
  return d.length >= 10 && d[4] === '-' && d[7] === '-' ? d.slice(5, 10) : d
}
