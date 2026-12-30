import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'

interface Props {
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
  className?: string
  children: ReactNode
}

/** Floating panel under (or above) its anchor. A popover, so a dialog never clips it. */
export function Popup({ anchor, onClose, className = '', children }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = ref.current!
    if (!el.matches(':popover-open')) el.showPopover()
    const place = () => {
      const a = anchor.current?.getBoundingClientRect()
      if (!a) return
      el.style.minWidth = `${a.width}px`
      const below = innerHeight - a.bottom - 14
      const above = a.top - 14
      const up = el.scrollHeight > below && above > below
      el.style.maxHeight = `${up ? above : below}px`
      el.style.top = `${up ? a.top - 6 - el.offsetHeight : a.bottom + 6}px`
      el.style.left = `${Math.max(8, Math.min(a.left, innerWidth - el.offsetWidth - 8))}px`
    }
    const onScroll = (e: Event) => { if (!el.contains(e.target as Node)) place() }
    place()
    addEventListener('resize', place)
    addEventListener('scroll', onScroll, true)
    return () => {
      removeEventListener('resize', place)
      removeEventListener('scroll', onScroll, true)
    }
  }, [anchor])

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!ref.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [anchor, onClose])

  return <div ref={ref} popover="manual" className={`popup ${className}`}>{children}</div>
}
