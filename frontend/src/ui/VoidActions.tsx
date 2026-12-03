import { useState } from 'react'
import type { CommandOutcome } from '../core/localCommands'
import { ptBR } from './i18n/pt-BR'

// The red trash button on a row of the full history (decision L5 of slice F3-3a; its look,
// decision AA10 of slice F5-2a), with a confirmation on the row like "Descartar". For the user
// it deletes the record; inside it is still a void (commands.voidEvent, ADR 0005 rule 1). Who
// decides whether the void is possible is checkVoid inside the command, never this component.
// The caller keys the row by event id, so another event starts unconfirmed. The row's own
// look while confirming comes from styles.css (.history__row:has(.history__confirm)). A row shows
// one action at a time (CC1): onActiveChange tells the row when this one leaves or comes back to idle.

interface VoidActionsProps {
  /** Runs commands.voidEvent with the site of the view at the moment of the tap. */
  onVoid: () => Promise<CommandOutcome>
  /** Called whenever the step moves between idle and anything else (active = not idle). */
  onActiveChange?: (active: boolean) => void
}

type Step = 'idle' | 'confirming' | 'voiding'

/** The trash can. Decorative: the button is named "Apagar registro". */
function TrashIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#B42318"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  )
}

function VoidActions({ onVoid, onActiveChange }: VoidActionsProps) {
  const [step, setStep] = useState<Step>('idle')
  const [failure, setFailure] = useState<'invalidSequence' | 'failed' | null>(null)

  async function confirm() {
    setStep('voiding')
    setFailure(null)
    let outcome: CommandOutcome | 'failed'
    try {
      outcome = await onVoid()
    } catch {
      // Includes voidEvent's throw for an event that is not in the history.
      outcome = 'failed'
    }
    switch (outcome) {
      case 'queued':
        // Nothing to do: the pending void hides the event from the view, so the row goes away.
        return
      case 'invalidSequence':
        setFailure('invalidSequence')
        break
      case 'notReady':
      case 'failed':
        setFailure('failed')
        break
    }
    setStep('idle')
    onActiveChange?.(false)
  }

  return (
    <>
      {step === 'idle' ? (
        <button
          type="button"
          className="history__delete"
          aria-label={ptBR.sites.voidAction}
          onClick={() => {
            setFailure(null)
            setStep('confirming')
            onActiveChange?.(true)
          }}
        >
          <TrashIcon />
        </button>
      ) : (
        <div className="history__confirm">
          {/* Disabled while voiding: a double tap would queue two voids of the same event. */}
          <button
            type="button"
            className="history__confirm-delete"
            disabled={step === 'voiding'}
            onClick={() => void confirm()}
          >
            {ptBR.sites.confirmVoid}
          </button>
          <button
            type="button"
            className="history__confirm-cancel"
            disabled={step === 'voiding'}
            onClick={() => {
              setStep('idle')
              onActiveChange?.(false)
            }}
          >
            {ptBR.projects.cancel}
          </button>
        </div>
      )}
      {failure === 'invalidSequence' && (
        <p role="alert" className="history__alert">
          {ptBR.sites.voidBlocked}
        </p>
      )}
      {failure === 'failed' && (
        <p role="alert" className="history__alert">
          {ptBR.projects.changeFailed}
        </p>
      )}
    </>
  )
}

export default VoidActions
