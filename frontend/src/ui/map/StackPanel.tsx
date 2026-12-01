import { useEffect, useId, useRef, type KeyboardEvent, type Ref } from 'react'
import type { BaitSiteView } from '../../core/localMerge'
import { ptBR } from '../i18n/pt-BR'
import { siteSummary } from '../siteText'
import StatusMark from '../StatusMark'

// The sites of an open stack (slice F4-6, decisions X4 and X5): a card at the bottom of the
// map, above the attribution. One row per site, in the view's order (never sorted); a row
// does what tapping a site's marker does.

interface StackPanelProps {
  /** The stack's sites, in the view's order: two or more. */
  sites: readonly BaitSiteView[]
  onOpenSite: (baitSiteId: string) => void
  /** The X and Escape inside the panel. */
  onClose: () => void
  panelRef?: Ref<HTMLElement>
}

/** Decorative: the button has the name. Shared with the site panel (slice F4-7). */
export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

/** Decorative: the row's text is its name. Shared with the site panel (slice F4-7). */
export function Chevron() {
  return (
    <svg className="stack-panel__chevron" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  )
}

function StackPanel({ sites, onOpenSite, onClose, panelRef }: StackPanelProps) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)

  // On open (the map screen remounts the panel for another stack), focus goes to the title, so
  // a screen reader reads what opened.
  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }

  return (
    <section ref={panelRef} className="stack-panel" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
      <div className="stack-panel__header">
        <h2 ref={titleRef} id={titleId} className="stack-panel__title" tabIndex={-1}>
          {ptBR.map.stackTitle(sites.length)}
        </h2>
        <button type="button" className="stack-panel__close" aria-label={ptBR.map.stackClose} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <ul className="stack-panel__list">
        {sites.map((site) => (
          <li key={site.id}>
            {/* The accessible name is the visible text: the name, then the summary. */}
            <button type="button" className="stack-panel__row" onClick={() => onOpenSite(site.id)}>
              <StatusMark replay={site.replay} />
              <span className="stack-panel__text">
                <span className="stack-panel__name">{site.name}</span>{' '}
                <span className="stack-panel__summary">{siteSummary(site)}</span>
              </span>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default StackPanel
