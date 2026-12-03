import { useState } from 'react'
import type { CommandOutcome, DateOutcome } from '../core/localCommands'
import type { LocalSpecies } from '../core/localStore'
import { ptBR } from './i18n/pt-BR'
import { speciesOptions } from './speciesOptions'

// "Identificar espécie" on a capture row of the full history without a valid identification
// (decisions N1 and N1-b of slice F3-3b; the caller decides when to show it): a chip that opens
// a species picker under it, on the row (slice F5-2a). The chip stays while the picker is open,
// and tapping it again is "Cancelar". Who decides whether the identification is possible is
// checkNewEvent inside recordEvent, never this component. The caller keys the row by event id,
// so another capture starts closed. No date: an identification is dated now (decision N2). A row
// shows one action at a time (CC1): onActiveChange tells the row when this one opens or closes.

interface IdentifyActionsProps {
  /** The catalogue as the view has it; the picker shows it in speciesOptions order. */
  species: readonly LocalSpecies[]
  /** Runs commands.recordEvent for this capture with the site of the view at the moment of the tap. */
  onIdentify: (speciesId: string) => Promise<CommandOutcome | DateOutcome>
  /** Called whenever the step moves between idle and anything else (active = not idle). */
  onActiveChange?: (active: boolean) => void
}

type Step = 'idle' | 'choosing' | 'saving'

type Failure = 'invalidSequence' | 'dateOutOfRange' | 'failed'

const FAILURE_TEXT = {
  invalidSequence: ptBR.sites.identifyFailed,
  dateOutOfRange: ptBR.sites.dateOutOfRange,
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

  async function save() {
    setStep('saving')
    setFailure(null)
    let outcome: CommandOutcome | DateOutcome | 'failed'
    try {
      outcome = await onIdentify(speciesId)
    } catch {
      outcome = 'failed'
    }
    switch (outcome) {
      case 'queued':
        // Closed: the capture row shows the new species by itself, from the view (and, now
        // identified, the caller no longer shows this chip).
        setStep('idle')
        onActiveChange?.(false)
        return
      // Anything else keeps the picker open with the choice, and says so on the row.
      case 'invalidSequence':
      case 'dateOutOfRange':
        setFailure(outcome)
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
      {/* Disabled while saving, like Cancelar: tapping it while open is Cancelar. */}
      <button
        type="button"
        className="identify__chip"
        aria-expanded={open}
        disabled={saving}
        onClick={() => {
          if (open) {
            setStep('idle')
            onActiveChange?.(false)
            return
          }
          setSpeciesId('')
          setFailure(null)
          setStep('choosing')
          onActiveChange?.(true)
        }}
      >
        <PlusIcon />
        {ptBR.sites.identifyAction}
      </button>
      {open && (
        <div className="identify">
          <label className="identify__field">
            {ptBR.sites.speciesLabel}
            <select value={speciesId} onChange={(event) => setSpeciesId(event.target.value)}>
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
