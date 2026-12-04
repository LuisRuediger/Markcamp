import { useEffect, useRef, useState } from 'react'
import type { DateOutcome, RecordOutcome } from '../core/localCommands'
import type { LocalSpecies } from '../core/localStore'
import { ptBR } from './i18n/pt-BR'
import { speciesOptions } from './speciesOptions'

// "Identificar espécie" on a capture row of the full history without a valid identification
// (decisions N1 and N1-b of slice F3-3b; the caller decides when to show it): a chip that opens
// a species picker under it, on the row (slice F5-2a). While the picker is open it takes the
// chip's place (CC3 of slice F5-2b), like the delete confirmation takes the trash button's: it
// closes only by its "Cancelar" or a queued save. Who decides whether the identification is
// possible is checkNewEvent inside recordEvent, never this component. The caller keys the row by
// event id, so another capture starts closed. No date: an identification is dated now (decision
// N2). A row shows one action at a time (CC1): onActiveChange tells the row when this one opens
// or closes.

interface IdentifyActionsProps {
  /** The catalogue as the view has it; the picker shows it in speciesOptions order. */
  species: readonly LocalSpecies[]
  /** Runs commands.recordEvent for this capture with the site of the view at the moment of the tap. */
  onIdentify: (speciesId: string) => Promise<RecordOutcome | DateOutcome>
  /** Called whenever the step moves between idle and anything else (active = not idle). */
  onActiveChange?: (active: boolean) => void
}

type Step = 'idle' | 'choosing' | 'saving'

type Failure = 'invalidSequence' | 'failed'

const FAILURE_TEXT = {
  invalidSequence: ptBR.sites.identifyFailed,
  failed: ptBR.sites.saveFailed,
} satisfies Record<Failure, string>

/** The chip's "+". Decorative: the chip's text is its name. */
function PlusIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#5C4500"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IdentifyActions({ species, onIdentify, onActiveChange }: IdentifyActionsProps) {
  const [step, setStep] = useState<Step>('idle')
  // '' = nothing chosen yet. There is no "Ainda não sei": an IDENTIFIED requires a species.
  const [speciesId, setSpeciesId] = useState('')
  const [failure, setFailure] = useState<Failure | null>(null)
  const chipRef = useRef<HTMLButtonElement>(null)
  // Set by "Cancelar" only: the chip it brings back gets the focus, which was on the picker that
  // is gone. Consumed in the effect below, once the chip is in the page again. Never set on a
  // queued save (the row then has no chip: the view has the identification) nor on mount.
  const focusChip = useRef(false)

  useEffect(() => {
    if (step !== 'idle' || !focusChip.current) return
    focusChip.current = false
    chipRef.current?.focus()
  }, [step])

  async function save() {
    setStep('saving')
    setFailure(null)
    let outcome: RecordOutcome | DateOutcome | 'failed'
    try {
      outcome = await onIdentify(speciesId)
    } catch {
      outcome = 'failed'
    }
    // A refused sequence is 'invalidSequence' here whatever its reason (DD3 of slice F5-2b): the
    // reasons speak of a date, and an identification has none (it is dated now), so it keeps
    // its own text. So does a date outside the window (FF1 of the fixes of slice F5-2c): dated
    // now, only a wrong device clock gives one, and the date texts would point to a field that
    // is not there.
    switch (typeof outcome === 'object' ? outcome.kind : outcome) {
      case 'queued':
        // Closed: the capture row shows the new species by itself, from the view (and, now
        // identified, the caller no longer shows this chip).
        setStep('idle')
        onActiveChange?.(false)
        return
      // Anything else keeps the picker open with the choice, and says so on the row.
      case 'invalidSequence':
      case 'dateInFuture':
      case 'dateTooEarly':
        setFailure('invalidSequence')
        break
      case 'notReady':
      case 'failed':
        setFailure('failed')
        break
    }
    setStep('choosing')
  }

  const open = step !== 'idle'
  const saving = step === 'saving'
  return (
    <>
      {/* Only while closed: the picker takes its place. No disabled: it is never shown while saving. */}
      {!open && (
        <button
          ref={chipRef}
          type="button"
          className="identify__chip"
          onClick={() => {
            setSpeciesId('')
            setFailure(null)
            setStep('choosing')
            onActiveChange?.(true)
          }}
        >
          <PlusIcon />
          {ptBR.sites.identifyAction}
        </button>
      )}
      {open && (
        <div className="identify">
          <label className="identify__field">
            {ptBR.sites.speciesLabel}
            {/* autoFocus: the picker mounts only when the user opens it (never with the row, never
                again on a failure, which keeps it mounted), and the chip that had the focus is gone. */}
            <select autoFocus value={speciesId} onChange={(event) => setSpeciesId(event.target.value)}>
              <option value="">{ptBR.sites.chooseSpecies}</option>
              {speciesOptions(species).map((option) => (
                <option key={option.id} value={option.id}>
                  {ptBR.sites.speciesOption(option.commonName, option.scientificName)}
                </option>
              ))}
            </select>
          </label>
          <div className="identify__buttons">
            {/* Disabled while saving: a double tap would queue two identifications with two ids. */}
            <button
              type="button"
              className="identify__save"
              disabled={saving || speciesId === ''}
              onClick={() => void save()}
            >
              {ptBR.sites.save}
            </button>
            <button
              type="button"
              className="identify__cancel"
              disabled={saving}
              onClick={() => {
                focusChip.current = true
                setStep('idle')
                onActiveChange?.(false)
              }}
            >
              {ptBR.projects.cancel}
            </button>
          </div>
          {failure !== null && <p role="alert">{FAILURE_TEXT[failure]}</p>}
        </div>
      )}
    </>
  )
}

export default IdentifyActions
