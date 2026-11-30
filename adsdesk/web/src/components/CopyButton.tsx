import { useEffect, useRef, useState, type MouseEvent } from 'react'

export type CopyButtonProps = {
  text: string
  label?: string
  copiedLabel?: string
  title?: string
  className?: string
  disabled?: boolean
  onCopied?: () => void
}

/** 通用剪贴板复制按钮，支持安全回退并阻止表行点击冒泡。 */
export function CopyButton({
  text,
  label = '复制',
  copiedLabel = '已复制',
  title = '复制到剪贴板',
  className = '',
  disabled = false,
  onCopied,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current)
    }
  }, [])

  async function handleCopy(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation()
    if (!text || disabled) return
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        ok = true
      }
    } catch {
      ok = false
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        ok = document.execCommand('copy')
        document.body.removeChild(ta)
      } catch {
        ok = false
      }
    }
    if (ok) {
      setCopied(true)
      onCopied?.()
      if (timerRef.current != null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1600)
    } else {
      setCopied(false)
    }
  }

  return (
    <button
      type="button"
      className={`btn copy-btn ${copied ? 'done' : ''}${className ? ` ${className}` : ''}`}
      title={title}
      disabled={disabled || !text}
      onClick={handleCopy}
    >
      {copied ? copiedLabel : label}
    </button>
  )
}

export default CopyButton
