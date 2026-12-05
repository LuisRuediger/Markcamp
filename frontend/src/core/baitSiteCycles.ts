import { statusAfter } from './baitSiteStateMachine'
import type { BaitSiteView, EventView } from './localMerge'

// A site's history in cycles (decisions AA16 and GG1 of slice F5-2d). A cycle is ADR 0005's: it
// starts at an INSTALLED and ends at a COLLECTED, a REMOVED or the next INSTALLED (a LOST does
// not end it). Every event belongs to the cycle of the latest INSTALLED at or before it, except
// an IDENTIFIED, which belongs to the cycle of the capture it identifies, whatever its date (the
// amendment of slice F5-2d). Nothing is stored: the cycles are derived from the same events, in
// the same order, as the replay.

/** The types that can end a cycle: the last status change of a closed cycle is one of them. */
export type CycleEndType = 'COLLECTED' | 'REMOVED' | 'LOST'

export type CycleEnd = EventView & { readonly type: CycleEndType }

export interface BaitSiteCycle {
  /** The INSTALLED that opens it; its id is the cycle's key (GG3). */
  readonly installed: EventView
  /** Its events in history order, the INSTALLED first. An IDENTIFIED is in its capture's cycle. */
  readonly events: readonly EventView[]
  /** null while open; else the last event of the cycle whose type changes the status (GG4). */
  readonly end: CycleEnd | null
}

function isCycleEnd(event: EventView): event is CycleEnd {
  return event.type === 'COLLECTED' || event.type === 'REMOVED' || event.type === 'LOST'
}

/**
 * The site's cycles, oldest first (history order, like the view): the screen reverses them,
 * never sorts them. [] when the site has no event (every one voided). null when the history is
 * invalid: the screen then keeps the simple list (AA16).
 *
 * One pass over site.events, already in history order and holding only non-voided events
 * (BaitSiteView's contract): never sorted here. An IDENTIFIED is appended to its capture's cycle
 * when the pass reaches it, so each cycle's events stay in history order.
 */
export function cyclesOf(site: BaitSiteView): readonly BaitSiteCycle[] | null {
  if (!site.replay.valid) return null
  const groups: { installed: EventView; events: EventView[] }[] = []
  // Each capture's cycle, for the IDENTIFIED that points to it. A capture always comes before its
  // identification in a valid history (the replay checks it), so it is here when needed.
  const cycleOfCapture = new Map<string, { events: EventView[] }>()
  for (const event of site.events) {
    if (event.type === 'INSTALLED') {
      groups.push({ installed: event, events: [event] })
      continue
    }
    const group =
      event.type === 'IDENTIFIED'
        ? event.identifiedEventId === null
          ? undefined
          : cycleOfCapture.get(event.identifiedEventId)
        : groups.at(-1)
    // An event before the first INSTALLED, or an identification of a capture in no cycle: does
    // not happen in a valid history (the replay guarantees it). The screen then falls back to
    // the simple list rather than break over a history.
    if (group === undefined) return null
    group.events.push(event)
    if (event.type === 'CAPTURED') cycleOfCapture.set(event.id, group)
  }

  const cycles: BaitSiteCycle[] = []
  for (const [index, { installed, events }] of groups.entries()) {
    // Its own INSTALLED opens it, so it is not where it ends.
    const lastChange = events.slice(1).findLast((event) => statusAfter(event.type) !== null)
    const closed = index < groups.length - 1 || lastChange?.type === 'COLLECTED' || lastChange?.type === 'REMOVED'
    if (!closed) {
      cycles.push({ installed, events, end: null })
      continue
    }
    // A closed cycle ends in a COLLECTED, a REMOVED, or a LOST followed by the next INSTALLED
    // (INSTALLED is allowed only from EMPTY and LOST). Anything else does not happen in a valid
    // history (the replay guarantees it); the screen then falls back to the simple list.
    if (lastChange === undefined || !isCycleEnd(lastChange)) return null
    cycles.push({ installed, events, end: lastChange })
  }
  return cycles
}

/**
 * The cycle's last capture, by history order; null when it has none (GG5). A cycle can hold two
 * (Captura → Perda → Captura is allowed): the last is the one its closed line names.
 */
export function lastCapture(cycle: BaitSiteCycle): EventView | null {
  return cycle.events.findLast((event) => event.type === 'CAPTURED') ?? null
}
