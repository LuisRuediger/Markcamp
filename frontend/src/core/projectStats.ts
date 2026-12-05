import type { BaitSiteStatus } from './baitSiteStateMachine'
import { effectiveSpeciesId } from './baitSiteRules'
import type { BaitSiteView } from './localMerge'

// A project's numbers, for the Lista (decisions II2 to II5 of slice F5-3b). Derived from the
// merged view only, like cyclesOf: nothing is stored, and the status is each site's replay, so
// there is no copy of the state machine here.

export interface SpeciesCount {
  /** null: captures with no species (none on the capture, none identified later). */
  readonly speciesId: string | null
  readonly count: number
}

export interface ProjectStats {
  /** Sites whose container is in the field: every valid status but EMPTY (II2). */
  readonly installed: number
  /** Sites by status, valid replays only: a site with an invalid history is in none. */
  readonly byStatus: Readonly<Record<BaitSiteStatus, number>>
  /** Every non-voided CAPTURED, confirmed or pending, closed cycles included (II3). */
  readonly captures: number
  /**
   * The captures by the species that counts (effectiveSpeciesId, II4), in the order each
   * species is first met: never sorted here (the screen orders it, with a locale).
   */
  readonly capturesBySpecies: readonly SpeciesCount[]
}

/**
 * One pass over the sites and their events. site.events holds only non-voided events, pending
 * ones included, minus those hidden by a pending void (BaitSiteView's contract), so every
 * CAPTURED in it counts, whatever the site's cycle or status. The captures of a site with an
 * invalid history count too: they were recorded; only its status is unknown (II2 and II3).
 */
export function projectStats(sites: readonly BaitSiteView[]): ProjectStats {
  // Keyed by every status: a new status does not compile until it is counted here.
  const byStatus: Record<BaitSiteStatus, number> = { EMPTY: 0, ARMED: 0, ACTIVE: 0, CAPTURED: 0, LOST: 0 }
  let installed = 0
  let captures = 0
  // A Map keeps insertion order: the first-seen order of the species.
  const bySpecies = new Map<string | null, number>()

  for (const site of sites) {
    if (site.replay.valid) {
      byStatus[site.replay.status] += 1
      if (site.replay.status !== 'EMPTY') installed += 1
    }
    for (const event of site.events) {
      if (event.type !== 'CAPTURED') continue
      captures += 1
      const speciesId = effectiveSpeciesId(site, event)
      bySpecies.set(speciesId, (bySpecies.get(speciesId) ?? 0) + 1)
    }
  }

  return {
    installed,
    byStatus,
    captures,
    capturesBySpecies: [...bySpecies].map(([speciesId, count]) => ({ speciesId, count })),
  }
}
