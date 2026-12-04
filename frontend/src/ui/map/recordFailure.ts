import type { RecordableType, SequenceRefusal } from '../../core/baitSiteRules'
import type { DateOutcome } from '../../core/localCommands'
import { formatDayMonthTime } from '../dateTime'
import { ptBR } from '../i18n/pt-BR'

// Why the site panel's form did not save (slice F5-2b), and its words. Its own file, not
// RecordForm.tsx: the form reports the failure and the panel shows it, in a box of its own
// above the panel (decision EE4 of slice F5-2c), and a component file exports components only
// (oxlint's only-export-components).

/**
 * A refused sequence keeps recordEvent's refusal as it came: its reason is written at render. A
 * date outside the window keeps which side was missed, as the command said it (FF1 of the fixes
 * of slice F5-2c).
 */
export type RecordFailure = SequenceRefusal | DateOutcome | 'failed'

/**
 * Why the date is refused (decision DD3 of slice F5-2b), from the reason checkNewEvent gave with
 * the refusal, never worked out again here: only the words are this screen's, and they also
 * depend on the type being recorded (FF1). The plain text when there is no reason.
 */
function refusalText({ reason }: SequenceRefusal, type: RecordableType): string {
  if (reason === null) return ptBR.sites.invalidSequence
  switch (reason.kind) {
    case 'beforeInstallation':
      return ptBR.sites.invalidBeforeInstallation(formatDayMonthTime(reason.installedAt))
    case 'notAllowed':
      return ptBR.sites.invalidStatusAtDate(type, reason.status, formatDayMonthTime(reason.since))
    case 'breaksLater':
      return ptBR.sites.invalidBreaksLater(type, reason.type, formatDayMonthTime(reason.occurredAt))
  }
}

/** type: the one the form was recording. */
export function recordFailureText(failure: RecordFailure, type: RecordableType): string {
  if (failure === 'dateInFuture') return ptBR.sites.dateInFuture
  if (failure === 'dateTooEarly') return ptBR.sites.dateTooEarly
  if (failure === 'failed') return ptBR.sites.saveFailed
  return refusalText(failure, type)
}
