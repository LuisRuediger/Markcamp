import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react'
import type { DateOutcome, LocalCommands } from '../../core/localCommands'
import type { SubmitOutcome } from '../../core/localSession'
import { chosenInstant, type DateChoice } from '../dateTime'
import DateTimeField from '../DateTimeField'
import { ptBR } from '../i18n/pt-BR'
import { CloseIcon } from './StackPanel'

// New site over the map (decision C3-b of slice F5-1): the card under the crosshair, with the
// name, the date link and "Salvar". The point saved is the one under the crosshair, placed by
// hand, so it has no GPS accuracy (locationAccuracyM null): a GPS denied or with no signal
// never blocks saving. Its only write is commands.createBaitSite, which also creates the
// INSTALLED event (decision K4).

interface NewSitePanelProps {
  projectId: string
  /** "Isca N", computed once when + was tapped. */
  suggestedName: string
  commands: Pick<LocalCommands, 'createBaitSite'>
  /** The map point under the crosshair now; null before the map exists. */
  pointAt: () => { latitude: number; longitude: number } | null
  /** The X and Escape inside the panel. */
  onClose: () => void
  /** The site is in the queue: the mode closes, the map stays where it is. */
  onSaved: () => void
  panelRef?: Ref<HTMLElement>
}

const FAILURE_TEXT = {
  dateInFuture: ptBR.sites.dateInFuture,
  dateTooEarly: ptBR.sites.dateTooEarly,
  failed: ptBR.sites.saveFailed,
} satisfies Record<DateOutcome | 'failed', string>

function NewSitePanel({ projectId, suggestedName, commands, pointAt, onClose, onSaved, panelRef }: NewSitePanelProps) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [name, setName] = useState(suggestedName)
  const [date, setDate] = useState<DateChoice>({ open: false })
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<DateOutcome | 'failed' | null>(null)
  // A save that ends after the panel closed changes nothing (decision L7 of slice F3-3a).
  // Set inside the effect, not only by useRef(true): StrictMode runs effects twice in
  // development, and the first cleanup would leave it false for good.
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // On open, focus goes to the title, so a screen reader reads what opened. Not the name: on
  // the iPhone that would open the keyboard, which comes only when the user taps the name.
  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }

  async function save() {
    // Read at the tap, before anything is awaited: the point the user sees under the crosshair.
    const point = pointAt()
    if (point === null) {
      setFailure('failed')
      return
    }
    setSaving(true)
    setFailure(null)
    let outcome: SubmitOutcome | DateOutcome | 'failed'
    try {
      outcome = await commands.createBaitSite({
        projectId,
        // Exactly as typed: the name rules live on the server.
        name,
        latitude: point.latitude,
        longitude: point.longitude,
        // Placed by hand: no GPS accuracy to report.
        locationAccuracyM: null,
        // Closed or left empty: null, which is "now" at save time.
        occurredAt: chosenInstant(date),
      })
    } catch {
      outcome = 'failed'
    }
    // The user closed the mode meanwhile: a late onSaved would close it again.
    if (!mounted.current) return
    switch (outcome) {
      case 'queued':
        onSaved()
        return
      // Anything else keeps everything on screen and says so: which side of the date window was
      // missed, as the command said it (FF1 of the fixes of slice F5-2c).
      case 'dateInFuture':
      case 'dateTooEarly':
        setFailure(outcome)
        break
      case 'notReady':
      case 'failed':
        setFailure('failed')
        break
    }
    setSaving(false)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!saving) void save()
  }

  return (
    <section ref={panelRef} className="new-site-panel" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
      <div className="site-panel__header">
        <h2 ref={titleRef} id={titleId} className="site-panel__title" tabIndex={-1}>
          {ptBR.sites.newSite}
        </h2>
        <button type="button" className="stack-panel__close" aria-label={ptBR.map.panelClose} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <form className="new-site-panel__form" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field__label">{ptBR.sites.nameLabel}</span>
          {/* required only: the name rules belong to the server, and a copy here would drift. */}
          <input className="field__input" required value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <DateTimeField value={date} onChange={setDate} />
        {failure !== null && (
          <div role="alert" className="site-panel__alert">
            {FAILURE_TEXT[failure]}
          </div>
        )}
        {/* Disabled only while saving: a double tap would queue two sites with two ids. */}
        <button type="submit" className="new-site-panel__save" disabled={saving}>
          {ptBR.sites.save}
        </button>
      </form>
    </section>
  )
}

export default NewSitePanel
