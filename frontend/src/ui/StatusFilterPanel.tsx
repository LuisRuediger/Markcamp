import { useEffect, useId, useRef, type AnimationEvent, type KeyboardEvent } from 'react'
import type { BaitSiteStatus } from '../core/baitSiteStateMachine'
import { ptBR } from './i18n/pt-BR'
import { CloseIcon } from './icons'
import { STATUS_MARK_MODIFIER } from './statusMarkModifier'

// The Lista's filter (decisions II6 and II11 of slice F5-3b): a panel from the bottom, over the
// bar, with one option per status and its count. Choosing one closes it; the X, Escape and a tap
// on the dim backdrop close it with nothing changed. When motion is allowed (JJ2 of slice F5-3c)
// it slides up on open and, on every way out, first slides back down while the backdrop fades:
// the caller sets closing, and this panel calls onClosed once the slide has ended (or after a
// fallback timer); only then does the caller unmount it, apply the chosen filter and give the
// focus back to the filter button, as on every close. No focus trap: one user, on an iPhone,
// where the backdrop already takes every tap outside the panel.

/** "Todas", or one status. */
export type StatusFilter = 'ALL' | BaitSiteStatus

/** The panel's order (II6): not BAIT_SITE_STATUSES's, which starts with EMPTY. */
const STATUS_ORDER: readonly BaitSiteStatus[] = ['ARMED', 'ACTIVE', 'CAPTURED', 'LOST', 'EMPTY']

interface StatusFilterPanelProps {
  /** Every site of the project, an invalid history included: the count of "Todas". */
  total: number
  /** The project's sites by status, valid histories only (projectStats). */
  byStatus: Readonly<Record<BaitSiteStatus, number>>
  selected: StatusFilter
  onChoose: (filter: StatusFilter) => void
  /** The X, Escape and the backdrop. */
  onClose: () => void
  /** Sliding out (JJ2): the caller ignores every choice and close while it is true. */
  closing: boolean
  /** The slide out has ended: called once per closing. */
  onClosed: () => void
}

/**
 * The slide out lasts 200 ms (filter-panel-out in styles.css). animationend can be missed (the
 * app sent to the background mid-slide), so the panel is closed after this anyway.
 */
const CLOSING_FALLBACK_MS = 300

/** Runs run unless done says it already ran. */
function runOnce(done: { current: boolean }, run: () => void) {
  if (done.current) return
  done.current = true
  run()
}

/** "Todas": a 2 × 2 grid of four dots in the statuses' colours. Decorative. */
function AllMark() {
  return (
    <svg className="filter-option__all" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <circle cx="5" cy="5" r="4" fill="var(--color-text)" />
      <circle cx="15" cy="5" r="4" fill="var(--color-active)" />
      <circle cx="5" cy="15" r="4" fill="var(--color-honey)" />
      <circle cx="15" cy="15" r="4" fill="var(--color-muted)" />
    </svg>
  )
}

/** A ✓ on the selected option. Decorative: aria-pressed says it. */
function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

function StatusFilterPanel({ total, byStatus, selected, onChoose, onClose, closing, onClosed }: StatusFilterPanelProps) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  // The latest onClosed, for the timer started when closing turned true.
  const onClosedRef = useRef(onClosed)
  const closedRef = useRef(false)

  // On open, focus goes to the title, so a screen reader reads what opened (as StackPanel's).
  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  useEffect(() => {
    onClosedRef.current = onClosed
  })

  // The fallback (JJ2): cleared on unmount, which onClosed causes when animationend came first.
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(() => runOnce(closedRef, () => onClosedRef.current()), CLOSING_FALLBACK_MS)
    return () => clearTimeout(timer)
  }, [closing])

  // Only the section's own slide: the children's animations bubble up to it too, and the slide
  // up on open ends here as well.
  function handleAnimationEnd(event: AnimationEvent) {
    if (event.target !== event.currentTarget || !closing) return
    runOnce(closedRef, onClosed)
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }

  // An option with no site is left out, unless it is the selected one: its count can drop to 0
  // after a sync, and the user still needs to see what is chosen.
  const statuses = STATUS_ORDER.filter((status) => byStatus[status] > 0 || status === selected)

  function option(filter: StatusFilter, label: string, count: number) {
    const pressed = filter === selected
    return (
      <li key={filter}>
        {/* The accessible name is the visible text: the name, then the count. */}
        <button type="button" className="filter-option" aria-pressed={pressed} onClick={() => onChoose(filter)}>
          {filter === 'ALL' ? <AllMark /> : <span className={`status-mark ${STATUS_MARK_MODIFIER[filter]}`} aria-hidden="true" />}
          <span className="filter-option__name">{label}</span>{' '}
          <span className="filter-option__count">{count}</span>
          <span className="filter-option__check">{pressed && <CheckIcon />}</span>
        </button>
      </li>
    )
  }

  return (
    <>
      {/* Over the whole screen, the bar included; a tap on it closes, like the X. */}
      <div className={closing ? 'filter-backdrop filter-backdrop--closing' : 'filter-backdrop'} aria-hidden="true" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={closing ? 'filter-panel filter-panel--closing' : 'filter-panel'}
        onKeyDown={handleKeyDown}
        onAnimationEnd={handleAnimationEnd}
      >
        <div className="filter-panel__handle" aria-hidden="true" />
        <div className="filter-panel__header">
          <h2 ref={titleRef} id={titleId} className="filter-panel__title" tabIndex={-1}>
            {ptBR.sites.filterTitle}
          </h2>
          <button type="button" className="stack-panel__close" aria-label={ptBR.sites.filterClose} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <ul className="filter-panel__list">
          {option('ALL', ptBR.sites.filterAll, total)}
          {statuses.map((status) => option(status, ptBR.sites.statusPlural[status], byStatus[status]))}
        </ul>
      </section>
    </>
  )
}

export default StatusFilterPanel
