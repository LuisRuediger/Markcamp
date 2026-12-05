import { useEffect, useId, useRef, type KeyboardEvent, type Ref } from 'react'
import type { BaitSiteView } from '../../core/localMerge'
import { ptBR } from '../i18n/pt-BR'
import { CloseIcon } from '../icons'
import SiteRow from '../SiteRow'

// The sites of an open stack (slice F4-6, decisions X4 and X5): a card at the bottom of the
// map, above the attribution. One row per site, in the view's order (never sorted); a row
// does what tapping a site's marker does. The row is SiteRow, the Lista's too (slice F5-3a).

interface StackPanelProps {
  /** The stack's sites, in the view's order: two or more. */
  sites: readonly BaitSiteView[]
  onOpenSite: (baitSiteId: string) => void
  /** The X and Escape inside the panel. */
  onClose: () => void
  panelRef?: Ref<HTMLElement>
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
            <SiteRow site={site} onOpen={() => onOpenSite(site.id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}

export default StackPanel
