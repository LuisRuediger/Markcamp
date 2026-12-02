import { effectiveSpeciesId, statusSince } from '../core/baitSiteRules'
import type { ReplayResult } from '../core/baitSiteStateMachine'
import type { BaitSiteRejection, BaitSiteView, EventView } from '../core/localMerge'
import type { LocalSpecies } from '../core/localStore'
import { formatDayMonth, formatDayMonthTime } from './dateTime'
import { ptBR } from './i18n/pt-BR'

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
 * A history row in two lines, for the full history's timeline (slice F5-2a): `title` is the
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

/** The same row on one line, for the compact panel: "Captura · 12/11, 15:30 · Jataí". */
export function eventSummary(site: BaitSiteView, event: EventView, species: readonly LocalSpecies[]): string {
  const { title, detail } = eventLines(site, event, species)
  return `${title} · ${detail}`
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
