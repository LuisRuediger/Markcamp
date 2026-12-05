import { lastCapture, type BaitSiteCycle, type CycleEnd } from '../core/baitSiteCycles'
import { effectiveSpeciesId, statusSince } from '../core/baitSiteRules'
import type { ReplayResult } from '../core/baitSiteStateMachine'
import type { BaitSiteRejection, BaitSiteView, EventView } from '../core/localMerge'
import type { LocalSpecies } from '../core/localStore'
import { formatDayMonth, formatDayMonthTime } from './dateTime'
import { ptBR, type CaptureSpecies } from './i18n/pt-BR'

// Words for a bait site, shared by the Lista's row, the stack panel and the site panel, so they
// cannot say different things about the same site. No "aguardando envio" anywhere here: what is
// still waiting to be sent shows only in Ajustes (decision AA11 of slice F5-2a).

function statusText(replay: ReplayResult): string {
  // Should not happen (the device checks every event before queueing it), but shown, not hidden.
  return replay.valid ? ptBR.sites.status[replay.status] : ptBR.sites.invalidHistory
}

/** "Capturada · desde 10/11": status, and since when the site is in it (statusSince, decision AA12). */
export function siteSummary(site: BaitSiteView): string {
  const since = statusSince(site)
  const details = [statusText(site.replay)]
  if (since !== null) details.push(ptBR.sites.since(formatDayMonth(since)))
  return details.join(' · ')
}

/** The common name of a species id; nothing when not found (catalogue never synced, or the species not in it yet). */
function speciesName(speciesId: string | null, species: readonly LocalSpecies[]): string | null {
  if (speciesId === null) return null
  return species.find((candidate) => candidate.id === speciesId)?.commonName ?? null
}

/**
 * A record in two parts, for the full history's timeline (slice F5-2a) and the compact panel's
 * rows (slice F5-2c): `title` is the
 * type, `detail` the date and time, then the species, then the capture an identification refers
 * to: "Captura" / "12/11, 15:30 · Jataí", "Identificação" / "17/11, 19:30 · Jataí · captura de
 * 12/11". A capture shows the species that counts (effectiveSpeciesId).
 */
export function eventLines(
  site: BaitSiteView,
  event: EventView,
  species: readonly LocalSpecies[],
): { title: string; detail: string } {
  const parts: string[] = [formatDayMonthTime(event.occurredAt)]
  const name = speciesName(event.type === 'CAPTURED' ? effectiveSpeciesId(site, event) : event.speciesId, species)
  if (name !== null) parts.push(name)
  if (event.type === 'IDENTIFIED') {
    // Nothing when not found: in a valid history the target is always among site.events.
    const target = site.events.find((candidate) => candidate.id === event.identifiedEventId)
    if (target !== undefined) parts.push(ptBR.sites.captureOf(formatDayMonth(target.occurredAt)))
  }
  return { title: ptBR.sites.eventTypes[event.type], detail: parts.join(' · ') }
}

/**
 * A closed cycle as one line of the full history (AA16 of slice F5-2d): `title` is how it ended
 * and when (GG4: "Coletada em 02/11"), `detail` its last capture with the species that counts
 * (GG5: "Captura de 15/10 · Jataí", "Captura de 20/08 · sem espécie"), or "Sem captura". `end` is
 * the cycle's own end, passed apart so the caller's check that it is closed carries over.
 */
export function cycleLines(
  site: BaitSiteView,
  cycle: BaitSiteCycle,
  end: CycleEnd,
  species: readonly LocalSpecies[],
): { title: string; detail: string } {
  const title = ptBR.sites.cycleEnded[end.type](formatDayMonth(end.occurredAt))
  const capture = lastCapture(cycle)
  if (capture === null) return { title, detail: ptBR.sites.cycleNoCapture }
  return { title, detail: ptBR.sites.cycleCapture(formatDayMonth(capture.occurredAt), captureSpecies(site, capture, species)) }
}

/**
 * The three ways a capture's species reads on a cycle's line: "sem espécie" only when the
 * species that counts is null; an id not in the catalogue says nothing, as eventLines does.
 */
function captureSpecies(site: BaitSiteView, capture: EventView, species: readonly LocalSpecies[]): CaptureSpecies {
  const speciesId = effectiveSpeciesId(site, capture)
  if (speciesId === null) return { kind: 'none' }
  const name = speciesName(speciesId, species)
  return name === null ? { kind: 'notInCatalogue' } : { kind: 'named', name }
}

/** What the server refused, naming the event when it is known. */
export function rejectionText(rejection: BaitSiteRejection): string {
  const { event } = rejection
  const described = event === null ? null : ptBR.sites.eventAt(ptBR.sites.eventTypes[event.type], formatDayMonthTime(event.occurredAt))
  switch (rejection.kind) {
    case 'createBaitSite':
      return ptBR.sites.rejectedSite
    case 'recordEvent':
      return described === null ? ptBR.sites.rejectedUnknown : ptBR.sites.rejectedRecord(described)
    case 'voidEvent':
      return described === null ? ptBR.sites.rejectedUnknown : ptBR.sites.rejectedVoid(described)
  }
}
