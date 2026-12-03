import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react'
import type { RecordableType, SequenceRefusal } from '../../core/baitSiteRules'
import type { DateOutcome, LocalCommands, NewEvent, RecordOutcome } from '../../core/localCommands'
import type { BaitSiteView } from '../../core/localMerge'
import type { LocalSpecies } from '../../core/localStore'
import { chosenInstant, formatDayMonthTime, type DateChoice } from '../dateTime'
import DateTimeField from '../DateTimeField'
import { ptBR } from '../i18n/pt-BR'
import { speciesOptions } from '../speciesOptions'
import { CloseIcon } from './StackPanel'

// One event of a chosen type for one bait site (decision L4 of slice F3-3a), as the third mode
// of the site panel (slice F5-2b, decisions C2-b and AA6: there is no Record screen): its date
// and, for a capture, an optional species. Its only write is commands.recordEvent. IDENTIFIED
// is not a type here (slice F3-3b). The panel only exists with a site, so there is no loading
// or "not found" state. The X is Cancelar (BB1), like Escape, which the panel handles.

interface RecordFormProps {
  projectId: string
  /** The site of this render: the view as it is now. */
  site: BaitSiteView
  type: RecordableType
  /** The catalogue as the view has it; the picker shows it in speciesOptions order. */
  species: readonly LocalSpecies[]
  commands: Pick<LocalCommands, 'recordEvent'>
  /** The panel's title id and ref: the form's title is the panel's name while it is open. */
  titleId: string
  titleRef: Ref<HTMLHeadingElement>
  /** The X: back to the compact panel, nothing recorded. */
  onCancel: () => void
  /** The event is in the queue: back to the compact panel. */
  onSaved: () => void
}

/** A refused sequence keeps recordEvent's refusal as it came: its reason is written at render. */
type Failure = SequenceRefusal | 'dateOutOfRange' | 'failed'

/**
 * Why the date is refused (decision DD3 of slice F5-2b), from the reason checkNewEvent gave with
 * the refusal, never worked out again here: only the words are this screen's. The plain text
 * when there is no reason.
 */
function refusalText({ reason }: SequenceRefusal): string {
  if (reason === null) return ptBR.sites.invalidSequence
  switch (reason.kind) {
    case 'beforeInstallation':
      return ptBR.sites.invalidBeforeInstallation(formatDayMonthTime(reason.installedAt))
    case 'notAllowed':
      return ptBR.sites.invalidStatusAtDate(ptBR.sites.status[reason.status], formatDayMonthTime(reason.since))
    case 'breaksLater':
      return ptBR.sites.invalidBreaksLater(
        ptBR.sites.eventAt(ptBR.sites.eventTypes[reason.type], formatDayMonthTime(reason.occurredAt)),
      )
  }
}

function failureText(failure: Failure): string {
  if (failure === 'dateOutOfRange') return ptBR.sites.dateOutOfRange
  if (failure === 'failed') return ptBR.sites.saveFailed
  return refusalText(failure)
}

/** The select's chevron. Decorative: the label names the field. */
function SelectChevron() {
  return (
    <svg
      className="record-form__chevron"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

function RecordForm({ projectId, site, type, species, commands, titleId, titleRef, onCancel, onSaved }: RecordFormProps) {
  // '' = "Ainda não sei" = speciesId null.
  const [speciesId, setSpeciesId] = useState('')
  const [date, setDate] = useState<DateChoice>({ open: false })
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  // A save that ends after the form closed changes nothing (decision L7 of slice F3-3a).
  // Set inside the effect, not only by useRef(true): StrictMode runs effects twice in
  // development, and the first cleanup would leave it false for good.
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function save(atTap: BaitSiteView) {
    setSaving(true)
    setFailure(null)
    // Narrowed by type, so the compiler refuses a species on anything but a capture.
    const event: NewEvent = type === 'CAPTURED' ? { type, speciesId: speciesId === '' ? null : speciesId } : { type }
    let outcome: RecordOutcome | DateOutcome | 'failed'
    try {
      outcome = await commands.recordEvent(projectId, atTap, { ...event, occurredAt: chosenInstant(date) })
    } catch {
      outcome = 'failed'
    }
    // The user cancelled meanwhile (the X, Escape, or the panel closed): a late onSaved would
    // close a form opened again since, or move the focus.
    if (!mounted.current) return
    if (outcome === 'queued') {
      onSaved()
      return
    }
    // Anything else keeps everything in the form and says so: a refused sequence with its reason.
    if (outcome === 'notReady' || outcome === 'failed') setFailure('failed')
    else setFailure(outcome)
    setSaving(false)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    // The site of this render: the view as it is at the tap, not when the form opened (N5).
    if (!saving) void save(site)
  }

  return (
    <>
      <div className="site-panel__header">
        <h2 ref={titleRef} id={titleId} className="site-panel__title record-form__title" tabIndex={-1}>
          {ptBR.sites.recordTitles[type]}
        </h2>
        <button type="button" className="stack-panel__close" aria-label={ptBR.projects.cancel} onClick={onCancel}>
          <CloseIcon />
        </button>
      </div>
      <p className="record-form__site">{site.name}</p>
      <form className="record-form" onSubmit={handleSubmit}>
        {type === 'CAPTURED' && (
          <label className="record-form__species">
            {ptBR.sites.speciesLabel}
            <select value={speciesId} onChange={(event) => setSpeciesId(event.target.value)}>
              {/* First and selected by default: a missing species never blocks a capture (ADR 0005). */}
              <option value="">{ptBR.sites.speciesUnknown}</option>
              {speciesOptions(species).map((option) => (
                <option key={option.id} value={option.id}>
                  {ptBR.sites.speciesOption(option.commonName, option.scientificName)}
                </option>
              ))}
            </select>
            <SelectChevron />
          </label>
        )}
        <DateTimeField value={date} onChange={setDate} />
        {failure !== null && (
          <div role="alert" className="site-panel__alert">
            {failureText(failure)}
          </div>
        )}
        {/* Disabled while saving: a double tap would queue two events with two ids. */}
        <button type="submit" className="new-site-panel__save" disabled={saving}>
          {ptBR.sites.save}
        </button>
      </form>
    </>
  )
}

export default RecordForm
