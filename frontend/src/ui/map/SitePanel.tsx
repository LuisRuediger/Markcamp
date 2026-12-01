import { useEffect, useId, useRef, type KeyboardEvent, type Ref } from 'react'
import { recordableEventTypes, type RecordableType } from '../../core/baitSiteRules'
import type { BaitSiteView, ProjectListEntry } from '../../core/localMerge'
import type { LocalSpecies } from '../../core/localStore'
import { ptBR } from '../i18n/pt-BR'
import { eventSummary, rejectionText, siteSummary } from '../siteText'
import StatusMark from '../StatusMark'
import { Chevron, CloseIcon } from './StackPanel'

// One bait site over the map (slice F4-7, decisions Y3 and Y10): a card at the bottom of the
// map, above the attribution, like the stack panel. It only reads and navigates (Y1): a type
// button opens the Record screen, "Ver histórico completo" the Site screen, and both come back
// to the map with this panel open. No distance, direction, drag handle or "Anular" here.

interface SitePanelProps {
  site: BaitSiteView
  project: ProjectListEntry
  species: readonly LocalSpecies[]
  /** The X and Escape inside the panel. */
  onClose: () => void
  onRecord: (type: RecordableType) => void
  onOpenHistory: () => void
  panelRef?: Ref<HTMLElement>
}

function SitePanel({ site, project, species, onClose, onRecord, onOpenHistory, panelRef }: SitePanelProps) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)

  // On open (the map screen remounts the panel for another site), focus goes to the title, so
  // a screen reader reads what opened.
  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }

  // The Site screen's rule, in the same order (see SiteScreen.tsx): the project's rejection
  // first, then the site's.
  const blocked = project.rejection !== null ? 'project' : site.rejection !== null ? 'site' : null
  // In the order recordableEventTypes returns, never sorted. Empty for an invalid history: the
  // status line already says so, and the Site screen is where it is fixed.
  const types = blocked === null ? recordableEventTypes(site) : []
  // Newest first: the view is in history order, so the last three, reversed, never sorted.
  const recent = site.events.slice(-3).toReversed()

  return (
    <section ref={panelRef} className="site-panel" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
      <div className="site-panel__header">
        <h2 ref={titleRef} id={titleId} className="site-panel__title" tabIndex={-1}>
          {site.name}
        </h2>
        <button type="button" className="stack-panel__close" aria-label={ptBR.map.panelClose} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <p className="site-panel__status">
        <StatusMark replay={site.replay} />
        {siteSummary(site)}
      </p>

      {blocked === 'project' && (
        <div className="site-panel__alert">
          <p>{ptBR.sites.projectRejected}</p>
        </div>
      )}
      {blocked === 'site' && site.rejection !== null && (
        <div className="site-panel__alert">
          <p className="site-panel__alert-title">{rejectionText(site.rejection)}</p>
          <p>{ptBR.map.panelRejectionHint}</p>
        </div>
      )}
      {types.length > 0 && (
        <div>
          <h3 className="site-panel__heading">{ptBR.sites.recordHeading}</h3>
          <div className="site-panel__types">
            {types.map((type) => (
              <button key={type} type="button" className="site-panel__type" onClick={() => onRecord(type)}>
                {ptBR.sites.eventTypes[type]}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 className="site-panel__heading">{ptBR.map.panelRecent}</h3>
        {recent.length === 0 ? (
          <p className="site-panel__empty">{ptBR.sites.emptyHistory}</p>
        ) : (
          <ul className="site-panel__events">
            {recent.map((event) => (
              <li key={event.id}>{eventSummary(site, event, species)}</li>
            ))}
          </ul>
        )}
      </div>

      <button type="button" className="site-panel__history" onClick={onOpenHistory}>
        <span>{ptBR.map.panelHistory}</span>
        <Chevron />
      </button>
    </section>
  )
}

export default SitePanel
