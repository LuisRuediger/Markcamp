import {
  BAIT_SITE_EVENT_TYPES,
  replay,
  statusAfter,
  type BaitSiteEventType,
  type BaitSiteStatus,
  type ReplayEvent,
} from './baitSiteStateMachine'
import { compareHistoryOrder, sortIntoHistoryOrder, type HistoryInstant, type HistoryOrderKey } from './historyOrder'
import type { BaitSiteView, EventView } from './localMerge'

// What the bait site screens need to know before offering an action (slice F3). Nothing is
// decided here: every answer is replay() over the site's merged history, seen from the
// screen. There is no copy of the transition table (ADR 0005), so the device cannot drift
// from the state machine that the shared cases file checks.

// Exactly "Isca", one space, 1 to 9 ASCII digits. [0-9], not \d, so the rule reads the same
// as written; case-sensitive. Nine digits keep the number far below 2^53.
const SUGGESTED_NAME = /^Isca ([0-9]{1,9})$/

/**
 * "Isca N": N = highest number among names exactly "Isca <1-9 digits>", plus 1; "Isca 1" when
 * none. Highest + 1, not count + 1: numbers have gaps (sites named otherwise, or numbers
 * skipped in the field), and a count would suggest a name already in use. The name is not
 * unique: this is only a suggestion, from the names of the project's merged bait sites.
 */
export function suggestBaitSiteName(existingNames: readonly string[]): string {
  let highest = 0
  for (const name of existingNames) {
    const digits = SUGGESTED_NAME.exec(name)?.[1]
    if (digits === undefined) continue
    highest = Math.max(highest, Number(digits))
  }
  return `Isca ${highest + 1}`
}

/**
 * Since when the site is in its status (decision AA12 of slice F5-2a): the occurredAt of the
 * last event in site.events whose type changes the status (statusAfter not null), confirmed or
 * pending; null when there is none. An inspection or an identification after a capture does
 * not move it. site.events is already in history order and holds only non-voided events, so
 * the last one found is the latest: never sorted here.
 */
export function statusSince(site: BaitSiteView): HistoryInstant | null {
  return site.events.findLast((event) => statusAfter(event.type) !== null)?.occurredAt ?? null
}

/**
 * The species that counts for this capture (ADR 0005, derived rule 4): the speciesId of the
 * latest IDENTIFIED in site.events pointing to it, by compareHistoryOrder (not by array
 * position), else the capture's own speciesId (null when it has none). site.events holds
 * only non-voided events, and a pending void already hides its event (P2), so a voided
 * identification never counts.
 *
 * Meant for CAPTURED events; for any other type it returns the event's own speciesId (only
 * a CAPTURED can be the target of an IDENTIFIED, ADR 0005, rule 5).
 */
export function effectiveSpeciesId(site: BaitSiteView, capture: EventView): string | null {
  if (capture.type !== 'CAPTURED') return capture.speciesId
  let latest: EventView | null = null
  for (const event of site.events) {
    if (event.type !== 'IDENTIFIED' || event.identifiedEventId !== capture.id) continue
    if (latest === null || compareHistoryOrder(event, latest) > 0) latest = event
  }
  return latest === null ? capture.speciesId : latest.speciesId
}

/**
 * Whether any IDENTIFIED in site.events points to this capture. site.events holds only
 * non-voided events (pending included; a pending void already hides its event, P2).
 * The Site screen offers "Identificar espécie" only when this is false (decision N1-b of
 * slice F3-3b): changing a species is voiding the identification, then identifying again.
 */
export function isIdentified(site: BaitSiteView, capture: EventView): boolean {
  return site.events.some((event) => event.type === 'IDENTIFIED' && event.identifiedEventId === capture.id)
}

// Stands for "an event recorded now" in recordableEventTypes. Only its position matters
// (last); it is not a UUID, so it cannot collide with a real event id.
const SIMULATED_ID = 'simulated-new-event'

/**
 * Every event type the type buttons may record. IDENTIFIED is not one: it is recorded from a
 * capture row, for that capture (decision L6 of slice F3-3; slice F3-3b).
 */
export type RecordableType = Exclude<BaitSiteEventType, 'IDENTIFIED'>

function isRecordable(type: BaitSiteEventType): type is RecordableType {
  return type !== 'IDENTIFIED'
}

/**
 * What the type buttons offer (decision L6 of slice F3-3): the types of BAIT_SITE_EVENT_TYPES
 * except IDENTIFIED, in that order, each kept when it would be valid if recorded now
 * (appended at the end of site.events). Empty when site.replay is invalid.
 */
export function recordableEventTypes(site: BaitSiteView): readonly RecordableType[] {
  if (!site.replay.valid) return []
  return BAIT_SITE_EVENT_TYPES.filter(isRecordable).filter((type) => {
    const simulated: ReplayEvent = { id: SIMULATED_ID, type, identifiedEventId: null }
    return replay([...site.events, simulated]).valid
  })
}

/**
 * Why a new event does not fit the site's history (decision DD3 of slice F5-2b), read from where
 * replay() stopped in the same sorted list that refused it. Data only: the screen writes the text.
 * - beforeInstallation: the event lands before the site's first INSTALLED (a history starts with
 *   one); installedAt is that INSTALLED's occurredAt.
 * - notAllowed: the event itself is not allowed at its place; status is the site's status just
 *   before it, since the occurredAt of the last event before it that changes the status.
 * - breaksLater: the event fits at its place, but a later event (its type and occurredAt) no
 *   longer does after it.
 */
export type SequenceReason =
  | { readonly kind: 'beforeInstallation'; readonly installedAt: HistoryInstant }
  | { readonly kind: 'notAllowed'; readonly status: BaitSiteStatus; readonly since: HistoryInstant }
  | { readonly kind: 'breaksLater'; readonly type: BaitSiteEventType; readonly occurredAt: HistoryInstant }

/**
 * A new event refused by checkNewEvent. reason is null when there is none to give: the site's
 * own history is already invalid (then any refusal could come from it, not from the new event),
 * or the site has no event left (every one voided), so there is no installation to name.
 */
export interface SequenceRefusal {
  readonly kind: 'invalidSequence'
  readonly reason: SequenceReason | null
}

/**
 * Whether the site's history stays valid with this event in its place by history order
 * (occurredAt, then id), not at the end. An event dated in the past may land in the middle,
 * and the server validates the history the same way (ADR 0005, rule 5). A refusal carries its
 * reason, read from this same replay: the place of an event with an equal occurredAt depends on
 * its id, so a second computation by the screen, without the id, could disagree.
 */
export function checkNewEvent(
  site: BaitSiteView,
  event: ReplayEvent & HistoryOrderKey,
): { readonly kind: 'ok' } | SequenceRefusal {
  const history: readonly (ReplayEvent & HistoryOrderKey)[] = [...site.events, event]
  const sorted = sortIntoHistoryOrder(history)
  const result = replay(sorted)
  if (result.valid) return { kind: 'ok' }
  return { kind: 'invalidSequence', reason: site.replay.valid ? sequenceReason(sorted, sorted.indexOf(event), result.firstInvalidIndex) : null }
}

/**
 * The reason, for a site whose own history is valid: the events before the new one are the
 * site's, unchanged, so replay() cannot stop before it. null if it did anyway, or when there is
 * no installation to name (an empty history: every event voided).
 */
function sequenceReason(
  sorted: readonly (ReplayEvent & HistoryOrderKey)[],
  index: number,
  firstInvalidIndex: number,
): SequenceReason | null {
  if (firstInvalidIndex > index) {
    const later = sorted[firstInvalidIndex]
    return later === undefined ? null : { kind: 'breaksLater', type: later.type, occurredAt: later.occurredAt }
  }
  if (firstInvalidIndex < index) return null
  if (index === 0) {
    // The site's first event, now right after the new one: its INSTALLED (a valid history starts
    // with one). The first, not the latest: a site installed again is only "before the
    // installation" before the first.
    const installation = sorted[1]
    return installation === undefined ? null : { kind: 'beforeInstallation', installedAt: installation.occurredAt }
  }
  const before = sorted.slice(0, index)
  const status = replay(before)
  const since = before.findLast((candidate) => statusAfter(candidate.type) !== null)
  if (!status.valid || since === undefined) return null
  return { kind: 'notAllowed', status: status.status, since: since.occurredAt }
}

/**
 * Whether the site's history stays valid without this event (ADR 0005: dependent events are
 * voided first, never in cascade). 'notFound' when the id is not among site.events.
 */
export function checkVoid(site: BaitSiteView, eventId: string): 'ok' | 'invalidSequence' | 'notFound' {
  if (!site.events.some((event) => event.id === eventId)) return 'notFound'
  return replay(site.events.filter((event) => event.id !== eventId)).valid ? 'ok' : 'invalidSequence'
}
