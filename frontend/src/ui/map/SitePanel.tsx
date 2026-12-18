import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { cyclesOf, type BaitSiteCycle, type CycleEnd } from '../../core/baitSiteCycles'
import { isIdentified, recordableEventTypes, type RecordableType } from '../../core/baitSiteRules'
import { statusAfter, type BaitSiteStatus } from '../../core/baitSiteStateMachine'
import type { LocalCommands } from '../../core/localCommands'
import type { BaitSiteView, EventView, ProjectListEntry } from '../../core/localMerge'
import type { LocalSession } from '../../core/localSession'
import type { LocalSpecies } from '../../core/localStore'
import { ptBR } from '../i18n/pt-BR'
import { Chevron, CloseIcon } from '../icons'
import IdentifyActions from '../IdentifyActions'
import RejectionActions from '../RejectionActions'
import { cycleLines, eventLines, rejectionText, siteSummary } from '../siteText'
import StatusMark from '../StatusMark'
import { STATUS_MARK_MODIFIER } from '../statusMarkModifier'
import VoidActions from '../VoidActions'
import { canRecord } from './canRecord'
import RecordForm from './RecordForm'
import { recordFailureText, type RecordFailure } from './recordFailure'
import { usePanelSlide, type PanelSlideProps } from './usePanelSlide'

// One bait site over the map (slice F4-7, decisions Y3 and Y10), where everything about a site
// happens (slice F5-2a, decision C2-b: there is no Site screen). A card at the bottom of the
// map, above the attribution, like the stack panel, in three modes kept in memory only, all at
// one height (decision EE3 of slice F5-2c, styles.css's --site-panel-height):
// - compact: the status, the site's rejection with "Tentar de novo" and "Descartar" (AA2), the
//   type buttons (each opens the form), the last three records as a small timeline (read only;
//   only the last one while a rejection is shown, EE5) and, at the foot, "Ver histórico
//   completo";
// - history (AA3): the title, the status and the rejection stay at the top and only the
//   timeline scrolls: the records of the current cycle, then each past cycle as one line that
//   a tap opens on its records (AA16 of slice F5-2d, CycleHistory; an invalid history keeps the
//   plain list of every record). Each record row has the trash button (AA10) and, on a capture
//   without a valid identification, "Identificar espécie" (N1). Deleting and identifying happen only here (AA4). A row shows one action at a
//   time (CC1): while one is under way, the other is hidden on that row;
// - record (slice F5-2b, C2-b and AA6): the form for one type (RecordForm) in the same box;
//   "Salvar" (queued) and Cancelar (its X, or Escape) go back to compact. Why a save failed
//   shows in a box of its own just above the panel, never inside it (EE4). The map screen is
//   told when they open and close it (onRecordingChange): meanwhile a press on the map keeps
//   the panel, and another site cannot be opened (BB2-b). A rejection or an invalid history
//   that arrives while it is open (canRecord false) also sends it back to compact, by itself
//   and with no notice (DD1); the map screen sees that from canRecord too, not from a call.
// The X and Escape go back to compact from the history and the form, and close the panel from
// compact. Going in (compact to history or form) the new content slides in from the right;
// going back, the compact content from the left (BB5, styles.css). The map screen keys the
// panel by site, so another site, a sync that removes it, or leaving the map all start compact.
// Its writes: commands.recordEvent (the form, and an identification), commands.voidEvent,
// local.retry and local.discard.

type Mode =
  | { readonly kind: 'compact' }
  | { readonly kind: 'history' }
  | { readonly kind: 'record'; readonly type: RecordableType }

const COMPACT: Mode = { kind: 'compact' }
const HISTORY: Mode = { kind: 'history' }

/** Where the focus goes after a change of mode. A type: that type button, else the title. */
type FocusTarget = 'title' | 'historyButton' | RecordableType

interface SitePanelProps extends PanelSlideProps {
  projectId: string
  site: BaitSiteView
  project: ProjectListEntry
  species: readonly LocalSpecies[]
  local: Pick<LocalSession, 'retry' | 'discard'>
  commands: Pick<LocalCommands, 'recordEvent' | 'voidEvent'>
  /** The X and Escape in compact: the panel closes. */
  onClose: () => void
  /**
   * The form opened (true) or closed (false): called from the handlers that do it, never on
   * mount, and not when canRecord closes it (DD1): that happens while rendering, where a parent's
   * state cannot be set, and the map screen derives it from canRecord itself.
   */
  onRecordingChange: (recording: boolean) => void
  panelRef?: Ref<HTMLElement>
}

/** The full history's dot: the status mark at 16 px, or a small grey dot when there is no status. */
function HistoryMark({ status }: { status: BaitSiteStatus | null }) {
  return status === null ? <span className="history__dot-neutral" /> : <span className={`status-mark ${STATUS_MARK_MODIFIER[status]}`} />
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
  const { title, detail } = eventLines(site, event, species)
  return (
    <li className="history__row">
      <div className="history__dot" aria-hidden="true">
        <HistoryMark status={statusAfter(event.type)} />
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

/** One record of the full history as a row, with its actions; last: no line under its dot. */
type RenderRecord = (event: EventView, last: boolean) => ReactNode

/**
 * The full history grouped by cycle (AA16 of slice F5-2d), for a valid history with at least one
 * record (cyclesOf neither null nor empty). In one list, the only scroller: the open cycle's
 * records, newest first, as before; then, when there is one and past cycles too, "Ciclos
 * anteriores"; then each closed cycle, newest first, as one line (CycleRow). cyclesOf gives them
 * oldest first: reversed here, never sorted.
 *
 * Which lines are open lives here (GG3), keyed by the id of the cycle's INSTALLED, which a sync
 * does not change. Mounted only in the history, so leaving it forgets them, and coming back starts
 * again from GG2: with no open cycle, the most recent closed one starts open, else none. Set once,
 * on mount: a sync that changes the cycles meanwhile does not apply the rule again (an id that is
 * gone just stays in the set, harmless).
 */
function CycleHistory({
  site,
  cycles,
  species,
  record,
}: {
  site: BaitSiteView
  cycles: readonly BaitSiteCycle[]
  species: readonly LocalSpecies[]
  record: RenderRecord
}) {
  // Only the latest cycle can be open (cyclesOf).
  const latest = cycles.at(-1)
  const open = latest !== undefined && latest.end === null ? latest : null
  const closed = open === null ? cycles : cycles.slice(0, -1)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const newest = closed.at(-1)
    return new Set(open === null && newest !== undefined ? [newest.installed.id] : [])
  })

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openRecords = open?.events.toReversed() ?? []
  const closedNewestFirst = closed.toReversed()
  return (
    <ul className="history">
      {openRecords.map((event, index) => record(event, index === openRecords.length - 1))}
      {open !== null && closed.length > 0 && (
        <li key="previous-cycles" className="history__subtitle">
          <h4>{ptBR.sites.previousCycles}</h4>
        </li>
      )}
      {closedNewestFirst.map((cycle, index) =>
        cycle.end === null ? null : (
          <CycleRow
            key={cycle.installed.id}
            site={site}
            cycle={cycle}
            end={cycle.end}
            species={species}
            expanded={expanded.has(cycle.installed.id)}
            last={index === closedNewestFirst.length - 1}
            onToggle={() => toggle(cycle.installed.id)}
            record={record}
          />
        ),
      )}
    </ul>
  )
}

/**
 * A closed cycle as one row of the history's timeline (AA16, GG4, GG5 of slice F5-2d): the dot of
 * the status its end left the site in, then one button with how it ended and its last capture, and
 * a chevron. Open, its records under the button, newest first, as the history's rows (with the
 * trash and "Identificar espécie"). The line under the dot is dashed while closed (none on the
 * list's last row), solid while open, down to its records.
 */
function CycleRow({
  site,
  cycle,
  end,
  species,
  expanded,
  last,
  onToggle,
  record,
}: {
  site: BaitSiteView
  cycle: BaitSiteCycle
  end: CycleEnd
  species: readonly LocalSpecies[]
  expanded: boolean
  last: boolean
  onToggle: () => void
  record: RenderRecord
}) {
  const { title, detail } = cycleLines(site, cycle, end, species)
  const records = cycle.events.toReversed()
  return (
    <li className="history__cycle">
      <div className="history__dot" aria-hidden="true">
        <HistoryMark status={statusAfter(end.type)} />
        {expanded ? <span className="history__line" /> : !last && <span className="history__line history__line--dashed" />}
      </div>
      <div className="history__cycle-body">
        {/* Its name is its text; the space between the two parts is for a screen reader, as in
            the compact rows (the flex column skips it). */}
        <button type="button" className="history__cycle-toggle" aria-expanded={expanded} onClick={onToggle}>
          <span className="history__cycle-text">
            <span className="history__cycle-title">{title}</span>{' '}
            <span className="history__cycle-detail">{detail}</span>
          </span>
          <span className="history__cycle-chevron">
            <Chevron />
          </span>
        </button>
        {expanded && (
          <ul className="history__cycle-records">
            {records.map((event, index) => record(event, index === records.length - 1))}
          </ul>
        )}
      </div>
    </li>
  )
}

/**
 * One record of the compact panel (EE3 of slice F5-2c): the full history's timeline made small,
 * on one line. A 12 px dot for the status the record leaves the site in (an 8 px grey dot when it
 * changes none, the same rule as HistoryRow), joined to the next row's dot by a line, then the
 * type and its detail, the detail cut with an ellipsis when the line is full. The space between
 * the two is not drawn (a flex container skips white space between its items): it keeps them
 * apart for a screen reader.
 */
function RecentRow({
  site,
  event,
  species,
  last,
}: {
  site: BaitSiteView
  event: EventView
  species: readonly LocalSpecies[]
  last: boolean
}) {
  const status = statusAfter(event.type)
  const { title, detail } = eventLines(site, event, species)
  return (
    <li className="recent__row">
      <span className="recent__dot" aria-hidden="true">
        {status === null ? (
          <span className="recent__dot-neutral" />
        ) : (
          <span className={`status-mark ${STATUS_MARK_MODIFIER[status]}`} />
        )}
        {!last && <span className="recent__line" />}
      </span>
      <span className="recent__title">{title}</span>{' '}
      <span className="recent__detail">{detail}</span>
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
  onClose,
  onRecordingChange,
  panelRef,
  rise,
  closing,
  onClosed,
}: SitePanelProps) {
  const titleId = useId()
  // Rising on open, sliding down on close (slice F5-4), up and down: not BB5's slide (below),
  // which moves the content sideways. The section of each mode takes it.
  const panelSlide = usePanelSlide({ rise, closing, onClosed })
  const titleRef = useRef<HTMLHeadingElement>(null)
  const historyButtonRef = useRef<HTMLButtonElement>(null)
  const typeButtonRefs = useRef(new Map<RecordableType, HTMLButtonElement>())
  const [mode, setMode] = useState<Mode>(COMPACT)
  // BB5: which way the content entered on the last change of mode; none on mount (opening the
  // panel does not slide). See the data-slide mark below for why it animates on every change.
  const [slide, setSlide] = useState<'in' | 'back' | null>(null)
  // Where the last change of mode sent the focus; none on mount. State, not a ref: DD1's change
  // happens while rendering, where a ref must not be written.
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null)
  // Why the form's last save did not queue (EE4): shown above the panel while the form is open.
  // Here, not in the form: the box is drawn outside the section, which clips what overflows it.
  const [formFailure, setFormFailure] = useState<RecordFailure | null>(null)

  // On open (the map screen remounts the panel for another site), focus goes to the title, so
  // a screen reader reads what opened. preventScroll: a rising panel (slice F5-4) is still
  // below the map's edge, and the browser would scroll the whole map screen up to show it.
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
  }, [])

  // A change of mode moves the focus to what the change asked for, once the new content is in
  // the page. Not on mount: the effect above has the focus then. Both are set only by change(),
  // and every change changes the mode, so this runs once per change.
  // preventScroll: the new content is still sliding in from the side, and Safari would scroll
  // the card sideways to show the focused element (EE1). Nothing here needs the scroll.
  useEffect(() => {
    if (focusTarget === null) return
    if (focusTarget === 'title') titleRef.current?.focus({ preventScroll: true })
    else if (focusTarget === 'historyButton') historyButtonRef.current?.focus({ preventScroll: true })
    // The button that opened the form, if the types still offer it; else the title.
    else (typeButtonRefs.current.get(focusTarget) ?? titleRef.current)?.focus({ preventScroll: true })
  }, [mode, focusTarget])

  /**
   * Every change of mode: the slide mark, the mode and where the focus goes next, together. The
   * form's failure goes with any of them: it belongs to the form that was open (EE4).
   */
  function change(next: Mode, focus: FocusTarget) {
    setFormFailure(null)
    setFocusTarget(focus)
    setSlide(next.kind === 'compact' ? 'back' : 'in')
    setMode(next)
  }

  function openRecord(type: RecordableType) {
    change({ kind: 'record', type }, 'title')
    onRecordingChange(true)
  }

  /** The form's X and Escape: nothing recorded, back to compact on the button that opened it. */
  function cancelRecord(type: RecordableType) {
    change(COMPACT, type)
    onRecordingChange(false)
  }

  /** queued: back to compact, on the title (the types may have changed). */
  function savedRecord() {
    change(COMPACT, 'title')
    onRecordingChange(false)
  }

  /** The X and Escape: back to compact from the history or the form; closed from compact. */
  function back() {
    switch (mode.kind) {
      case 'history':
        change(COMPACT, 'historyButton')
        return
      case 'record':
        cancelRecord(mode.type)
        return
      case 'compact':
        onClose()
        return
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    back()
  }

  // DD1 of slice F5-2b: the site can no longer record (a rejection on it or on its project, or an
  // invalid history, from a sync or another tab) while the form is open, so the form goes back to
  // compact by itself, where the rejection box says why; what was chosen in it is lost. Adjusted
  // while rendering, like HistoryRow's reset (CC1), not in an effect: the form is never committed
  // with a site it cannot record on. change() sets the 'back' mark and the title as the focus
  // target, as any other way back, and drops the form's failure (all of it is state, so this is
  // allowed while rendering); the focus effect moves it once compact is in the page. Not when
  // only the form's type stopped being offered: Salvar's check says so then.
  const recordable = canRecord(site, project)
  if (mode.kind === 'record' && !recordable) change(COMPACT, 'title')

  // The mode's content, in the box BB5 slides; the section around it does not move.
  // The data-slide mark relies on every change of mode going to or from compact: 'in' and 'back'
  // then alternate, so the animation name of styles.css changes on each change and the browser
  // plays it again. A direct change between two modes other than compact would set the same mark
  // twice in a row, and that change would not animate.
  const content = (children: ReactNode) => (
    <div className="site-panel__content" data-slide={slide ?? undefined}>
      {children}
    </div>
  )

  if (mode.kind === 'record') {
    return (
      <>
        {/* EE4: the form's failure, just above the panel (styles.css), so the panel never grows
            for it. A sibling before the section, not its child: the section clips what overflows
            it, and a press on the box is not inside panelRef (the map screen keeps the form open
            on any press meanwhile, AA6). */}
        {formFailure !== null && (
          <div role="alert" className="site-panel-alert">
            {recordFailureText(formFailure, mode.type)}
          </div>
        )}
        <section
          ref={panelRef}
          className={`site-panel site-panel--record${panelSlide.modifiers}`}
          inert={panelSlide.inert}
          aria-labelledby={titleId}
          onKeyDown={handleKeyDown}
          onTransitionEnd={panelSlide.onTransitionEnd}
        >
          {content(
            <RecordForm
              projectId={projectId}
              site={site}
              type={mode.type}
              species={species}
              commands={commands}
              titleId={titleId}
              titleRef={titleRef}
              onCancel={() => cancelRecord(mode.type)}
              onSaved={savedRecord}
              onFailure={setFormFailure}
            />,
          )}
        </section>
      </>
    )
  }

  // A rejected item blocks every later item of the same site (decision E2 of slice F2c), so
  // anything recorded, deleted or identified now would only pile up behind it. The project
  // first: everything in a rejected project is blocked behind it, and it is fixed on Projetos.
  const blocked = project.rejection !== null ? 'project' : site.rejection !== null ? 'site' : null
  // In the order recordableEventTypes returns, never sorted. None while canRecord is false: with
  // a rejection (above), or an invalid history: the status line already says so, and the full
  // history's trash button is how it gets fixed.
  const types = recordable ? recordableEventTypes(site) : []
  // Identifying follows the type buttons, deleting does not: both hidden with a rejection, but
  // an invalid history keeps the trash button (it is how it gets fixed) and loses "Identificar
  // espécie" (an identification there would only be refused).
  const canVoid = blocked === null
  const canIdentify = recordable

  const alert =
    blocked === 'project' ? (
      <div className="alert-box">
        <p>{ptBR.sites.projectRejected}</p>
      </div>
    ) : blocked === 'site' && site.rejection !== null ? (
      <div className="alert-box alert-box--actions">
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
          aria-label={mode.kind === 'history' ? ptBR.map.closeHistory : ptBR.map.panelClose}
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

  if (mode.kind === 'history') {
    // Newest first: the view is in history order, so reversed, never sorted. The same for the
    // cycles (cyclesOf gives them in history order) and for each cycle's records (CycleHistory).
    // null for an invalid history: the plain list of every record, as before the cycles (AA16).
    const history = site.events.toReversed()
    const cycles = cyclesOf(site)
    // One record row, in the plain list or in a cycle, with the same actions.
    const record: RenderRecord = (event, last) => (
      <HistoryRow
        key={event.id}
        site={site}
        event={event}
        species={species}
        last={last}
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
    )
    return (
      <section
        ref={panelRef}
        className={`site-panel site-panel--history${panelSlide.modifiers}`}
        inert={panelSlide.inert}
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
        onTransitionEnd={panelSlide.onTransitionEnd}
      >
        {content(
          <>
            {header}
            <h3 className="site-panel__heading">{ptBR.sites.historyHeading}</h3>
            {history.length === 0 ? (
              <p className="site-panel__empty">{ptBR.sites.emptyHistory}</p>
            ) : cycles === null ? (
              <ul className="history">{history.map((event, index) => record(event, index === history.length - 1))}</ul>
            ) : (
              <CycleHistory site={site} cycles={cycles} species={species} record={record} />
            )}
          </>,
        )}
      </section>
    )
  }

  // Newest first: the view is in history order, so the last ones, reversed, never sorted. Three
  // (EE3), or one while a rejection box is shown (EE5): the box is taller than the type buttons
  // it replaces, and with three records the panel's one height would not hold it. An invalid
  // history has no box (the status line says so) and keeps three.
  const recent = site.events.slice(blocked === null ? -3 : -1).toReversed()

  return (
    <section
      ref={panelRef}
      className={`site-panel${panelSlide.modifiers}`}
      inert={panelSlide.inert}
      aria-labelledby={titleId}
      onKeyDown={handleKeyDown}
      onTransitionEnd={panelSlide.onTransitionEnd}
    >
      {content(
        <>
          {header}
          {types.length > 0 && (
            <div>
              <h3 className="site-panel__heading">{ptBR.sites.recordHeading}</h3>
              <div className="site-panel__types">
                {types.map((type) => (
                  <button
                    key={type}
                    ref={(element) => {
                      if (element === null) typeButtonRefs.current.delete(type)
                      else typeButtonRefs.current.set(type, element)
                    }}
                    type="button"
                    className="site-panel__type"
                    onClick={() => openRecord(type)}
                  >
                    {ptBR.sites.eventTypes[type]}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <h3 className="site-panel__heading">{blocked === null ? ptBR.map.panelRecent : ptBR.map.panelLast}</h3>
            {recent.length === 0 ? (
              <p className="site-panel__empty">{ptBR.sites.emptyHistory}</p>
            ) : (
              <ul className="site-panel__events">
                {recent.map((event, index) => (
                  <RecentRow key={event.id} site={site} event={event} species={species} last={index === recent.length - 1} />
                ))}
              </ul>
            )}
          </div>

          <button ref={historyButtonRef} type="button" className="site-panel__history" onClick={() => change(HISTORY, 'title')}>
            <span>{ptBR.map.panelHistory}</span>
            <Chevron />
          </button>
        </>,
      )}
    </section>
  )
}

export default SitePanel
