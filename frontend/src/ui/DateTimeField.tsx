import type { DateChoice } from './dateTime'
import { ptBR } from './i18n/pt-BR'

// The date link of the New site panel and the site panel's form (one component, so the two
// cannot drift).
// Closed means "now, at save time"; "alterar data e hora" opens a datetime-local input and
// "usar agora" closes it again. The parent keeps the choice and reads it with chosenInstant.

interface DateTimeFieldProps {
  value: DateChoice
  onChange: (next: DateChoice) => void
}

function DateTimeField({ value, onChange }: DateTimeFieldProps) {
  if (!value.open) {
    return (
      <button type="button" className="link-button" onClick={() => onChange({ open: true, value: '' })}>
        {ptBR.sites.changeDate}
      </button>
    )
  }
  return (
    <>
      <label>
        {ptBR.sites.dateLabel}
        {/* No max: the date window (2000 to now, ADR 0005 rule 2) is checked by the command (L8),
            with "now" at save time and the app's own text. A max here would make the browser
            block the submit with its own message, and would be frozen at the time the field
            opened, refusing a valid time chosen minutes later. */}
        <input
          type="datetime-local"
          value={value.value}
          onChange={(event) => onChange({ ...value, value: event.target.value })}
        />
      </label>
      <button type="button" className="link-button" onClick={() => onChange({ open: false })}>
        {ptBR.sites.useNow}
      </button>
    </>
  )
}

export default DateTimeField
