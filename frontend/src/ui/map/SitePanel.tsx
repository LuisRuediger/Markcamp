import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { isIdentified, recordableEventTypes, type RecordableType } from '../../core/baitSiteRules'
import { statusAfter } from '../../core/baitSiteStateMachine'
import type { LocalCommands } from '../../core/localCommands'
import type { BaitSiteView, EventView, ProjectListEntry } from '../../core/localMerge'
import type { LocalSession } from '../../core/localSession'
import type { LocalSpecies } from '../../core/localStore'
import { ptBR } from '../i18n/pt-BR'
import IdentifyActions from '../IdentifyActions'
import RejectionActions from '../RejectionActions'
import { eventLines, eventSummary, rejectionText, siteSummary } from '../siteText'
import StatusMark from '../StatusMark'
import { STATUS_MARK_MODIFIER } from '../statusMarkModifier'
import VoidActions from '../VoidActions'
import { Chevron, CloseIcon } from './StackPanel'

// One bait site over the map (slice F4-7, decisions Y3 and Y10), where everything about a site
// happens (slice F5-2a, decision C2-b: there is no Site screen). A card at the bottom of the
// map, above the attribution, like the stack panel, in two modes kept in memory only:
// - compact: the status, the site's rejection with "Tentar de novo" and "Descartar" (AA2), the
//   type buttons (each opens the Record screen, which comes back to the map with this panel
//   open), the last two records (read only) and "Ver histórico completo";
// - history (AA3): the panel grows up to just under the header card; the title, the status and
//   the rejection stay at the top and only the timeline of every record scrolls, each row with
//   the trash button (AA10) and, on a capture without a valid identification, "Identificar
//   espécie" (N1). Deleting and identifying happen only here (AA4). A row shows one action at a
//   time (CC1): while one is under way, the other is hidden on that row.
// The X and Escape go back to compact from the history, and close the panel from compact. The
// map screen keys the panel by site, so another site, a sync that removes it, Record and back,
// or leaving the map all start compact. Its writes: commands.voidEvent, commands.recordEvent
// (an identification), local.retry and local.discard.

type Mode = 'compact' | 'history'

interface SitePanelProps {
  projectId: string
  site: BaitSiteView
  project: ProjectListEntry
  species: readonly LocalSpecies[]
  local: Pick<LocalSession, 'retry' | 'discard'>
  commands: Pick<LocalCommands, 'recordEvent' | 'voidEvent'>
  /**
   * The history's top, in the map screen's pixels: just under the header card, measured by the
   * map screen. null until measured.
   */
  historyTop: number | null
  /** The X and Escape in compact: the panel closes. */
  onClose: () => void
  onRecord: (type: RecordableType) => void
  panelRef?: Ref<HTMLElement>
}

/**
 * One record of the timeline: a dot for the status the record leaves the site in (a small grey
 * dot when it changes none), joined to the next row by a line, then its two lines of text.
 */
function HistoryRow({
  site,
  event,
  species,
  last,
  canVoid,
  canIdentify,
  onVoid,
  onIdentify,
}: {
  site: BaitSiteView
  event: EventView
  species: readonly LocalSpecies[]
  last: boolean
  canVoid: boolean
  canIdentify: boolean
  onVoid: () => ReturnType<LocalCommands['voidEvent']>
  onIdentify: (speciesId: string) => ReturnType<LocalCommands['recordEvent']>
}) {
  // Which action is under way on this row (CC1): while one is, the other is not shown.
  const [active, setActive] = useState<'void' | 'identify' | null>(null)
  const showsIdentify = canIdentify && event.type === 'CAPTURED' && !isIdentified(site, event)
  // A rejection or an invalid history hides the component without its handlers running: the row
  // forgets the action instead of leaving the other one hidden.
  if ((active === 'void' && !canVoid) || (active === 'identify' && !showsIdentify)) setActive(null)
  const status = statusAfter(event.type)
  const { title, detail } = eventLines(site, event, species)
  return (
    <li className="history__row">
      <div className="history__dot" aria-hidden="true">
        {status === null ? (
          <span className="history__dot-neutral" />
        ) : (
          <span className={`status-mark ${STATUS_MARK_MODIFIER[status]}`} />
        )}
        {!last && <span className="history__line" />}
      </div>
      <div className="history__body">
        <p className="history__title">{title}</p>
        <p className="history__detail">{detail}</p>
        {canVoid && active !== 'identify' && (
          <VoidActions onVoid={onVoid} onActiveChange={(on) => setActive(on ? 'void' : null)} />
        )}
        {showsIdentify && active !== 'void' && (
          <IdentifyActions
            species={species}
            onIdentify={onIdentify}
            onActiveChange={(on) => setActive(on ? 'identify' : null)}
          />
        )}
      </div>
    </li>
  )
}

function SitePanel({
  projectId,
  site,
  project,
  species,
  local,
  commands,
  historyTop,
  onClose,
  onRecord,
  panelRef,
}: SitePanelProps) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const historyButtonRef = useRef<HTMLButtonElement>(null)
  const [mode, setMode] = useState<Mode>('compact')

  // On open (the map screen remounts the panel for another site), focus goes to the title, so
  // a screen reader reads what opened.
  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  // A change of mode: into the history, the title (what is shown now); back to compact, the
  // button that opened the history. Not on mount: the effect above has the focus then.
  const shownMode = useRef<Mode>(mode)
  useEffect(() => {
    if (shownMode.current === mode) return
    shownMode.current = mode
    if (mode === 'history') titleRef.current?.focus()
    else historyButtonRef.current?.focus()
  }, [mode])

  /** The X and Escape: back to compact from the history; closed from compact. */
  function back() {
    if (mode === 'history') setMode('compact')
    else onClose()
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    back()
  }

  // A rejected item blocks every later item of the same site (decision E2 of slice F2c), so
  // anything recorded, deleted or identified now would only pile up behind it. The project
  // first: everything in a rejected project is blocked behind it, and it is fixed on Projetos.
  const blocked = project.rejection !== null ? 'project' : site.rejection !== null ? 'site' : null
  // In the order recordableEventTypes returns, never sorted. Empty for an invalid history: the
  // status line already says so, and the full history's trash button is how it gets fixed.
  const types = blocked === null ? recordableEventTypes(site) : []
  // Identifying follows the type buttons, deleting does not: both hidden with a rejection, but
  // an invalid history keeps the trash button (it is how it gets fixed) and loses "Identificar
  // espécie" (an identification there would only be refused).
  const canVoid = blocked === null
  const canIdentify = blocked === null && site.replay.valid

  const alert =
    blocked === 'project' ? (
      <div className="site-panel__alert">
        <p>{ptBR.sites.projectRejected}</p>
      </div>
    ) : blocked === 'site' && site.rejection !== null ? (
      <div className="site-panel__alert site-panel__alert--actions">
        <RejectionActions
          key={site.rejection.seq}
          text={rejectionText(site.rejection)}
          seq={site.rejection.seq}
          local={local}
          hint={ptBR.map.panelRejectionHint}
        />
      </div>
    ) : null

  const header = (
    <>
      <div className="site-panel__header">
        <h2 ref={titleRef} id={titleId} className="site-panel__title" tabIndex={-1}>
          {site.name}
        </h2>
        <button
          type="button"
          className="stack-panel__close"
          aria-label={mode === 'history' ? ptBR.map.closeHistory : ptBR.map.panelClose}
          onClick={back}
        >
          <CloseIcon />
        </button>
      </div>
      <p className="site-panel__status">
        <StatusMark replay={site.replay} />
        {siteSummary(site)}
      </p>
      {alert}
    </>
  )

  if (mode === 'history') {
    // Newest first: the view is in history order, so reversed, never sorted.
    const history = site.events.toReversed()
    return (
      <section
        ref={panelRef}
        className="site-panel site-panel--history"
        // Until measured, styles.css's top: under where the header card usually ends.
        style={historyTop === null ? undefined : { top: historyTop }}
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
      >
        {header}
        <h3 className="site-panel__heading">{ptBR.sites.historyHeading}</h3>
        {history.length === 0 ? (
          <p className="site-panel__empty">{ptBR.sites.emptyHistory}</p>
        ) : (
          <ul className="history">
            {history.map((event, index) => (
              <HistoryRow
                key={event.id}
                site={site}
                event={event}
                species={species}
                last={index === history.length - 1}
                canVoid={canVoid}
                canIdentify={canIdentify}
                // site, not a copy from when the row appeared: the view as it is at the tap (N5).
                onVoid={() => commands.voidEvent(projectId, site, event.id)}
                onIdentify={(speciesId) =>
                  commands.recordEvent(projectId, site, {
                    type: 'IDENTIFIED',
                    speciesId,
                    identifiedEventId: event.id,
                    occurredAt: null,
                  })
                }
              />
            ))}
          </ul>
        )}
      </section>
    )
  }

  // Newest first: the view is in history order, so the last two, reversed, never sorted.
  const recent = site.events.slice(-2).toReversed()

  return (
    <section ref={panelRef} className="site-panel" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
      {header}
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

      <button ref={historyButtonRef} type="button" className="site-panel__history" onClick={() => setMode('history')}>
        <span>{ptBR.map.panelHistory}</span>
        <Chevron />
      </button>
    </section>
  )
}

export default SitePanel
