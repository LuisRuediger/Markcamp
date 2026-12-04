import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react'
import type { RecordableType } from '../../core/baitSiteRules'
import type { DateOutcome, LocalCommands, NewEvent, RecordOutcome } from '../../core/localCommands'
import type { BaitSiteView } from '../../core/localMerge'
import type { LocalSpecies } from '../../core/localStore'
import { chosenInstant, type DateChoice } from '../dateTime'
import DateTimeField from '../DateTimeField'
import { ptBR } from '../i18n/pt-BR'
import { speciesOptions } from '../speciesOptions'
import type { RecordFailure } from './recordFailure'
import { CloseIcon } from './StackPanel'

// One event of a chosen type for one bait site (decision L4 of slice F3-3a), as the third mode
// of the site panel (slice F5-2b, decisions C2-b and AA6: there is no Record screen): its date
// and, for a capture, an optional species. Its only write is commands.recordEvent. IDENTIFIED
// is not a type here (slice F3-3b). The panel only exists with a site, so there is no loading
// or "not found" state. The X is Cancelar (BB1), like Escape, which the panel handles. Why a
// save failed is not shown here: the form reports it (onFailure) and the panel shows it in a box
// of its own above it, so the panel never grows for a message (decision EE4 of slice F5-2c). The
// box speaks of what was tried, so a change to the date or the species clears it (FF2 of the
// fixes of slice F5-2c).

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
  /** Why the save did not queue, for the panel to show; null when a save starts or the date or species changes. */
  onFailure: (failure: RecordFailure | null) => void
}

/** What the date field holds: '' when closed, which is "now", like an open field left empty. */
function dateInput(choice: DateChoice): string {
  return choice.open ? choice.value : ''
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

function RecordForm({
  projectId,
  site,
  type,
  species,
  commands,
  titleId,
  titleRef,
  onCancel,
  onSaved,
  onFailure,
}: RecordFormProps) {
  // '' = "Ainda não sei" = speciesId null.
  const [speciesId, setSpeciesId] = useState('')
  const [date, setDate] = useState<DateChoice>({ open: false })
  const [saving, setSaving] = useState(false)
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
    onFailure(null)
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
    // Anything else keeps everything in the form and says so (in the panel's box, EE4): a refused
    // sequence with its reason, or which side of the date window was missed.
    if (outcome === 'notReady' || outcome === 'failed') onFailure('failed')
    else onFailure(outcome)
    setSaving(false)
  }

  /**
   * FF2: a change of the date (typing, the picker, "usar agora") clears the box. Opening the field
   * does not: closed and open but empty are both "now", so what would be saved is the same.
   */
  function changeDate(next: DateChoice) {
    if (dateInput(next) !== dateInput(date)) onFailure(null)
    setDate(next)
  }

  function changeSpecies(next: string) {
    onFailure(null)
    setSpeciesId(next)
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
            <select value={speciesId} onChange={(event) => changeSpecies(event.target.value)}>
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
        <DateTimeField value={date} onChange={changeDate} />
        {/* Disabled while saving: a double tap would queue two events with two ids. */}
        <button type="submit" className="new-site-panel__save" disabled={saving}>
          {ptBR.sites.save}
        </button>
      </form>
    </>
  )
}

export default RecordForm
