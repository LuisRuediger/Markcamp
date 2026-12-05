import { describe, expect, test } from 'vitest'
import type { BaitSiteEventType } from './baitSiteStateMachine'
import { toHistoryInstant, type HistoryInstant } from './historyOrder'
import { mergeProject, type BaitSiteView } from './localMerge'
import type { LocalBaitSite, LocalEvent, QueueItem, QueuePayload } from './localStore'
import { projectStats } from './projectStats'

const P = 'p-1'

function instant(value: string): HistoryInstant {
  const result = toHistoryInstant(value)
  if (result === null) throw new Error(`not an instant: ${value}`)
  return result
}

const day = (n: number): HistoryInstant => instant(`2026-11-${String(n).padStart(2, '0')}T10:00:00Z`)

function site(id: string): LocalBaitSite {
  return { id, projectId: P, name: id, latitude: -27.1, longitude: -49.1, locationAccuracyM: 5, createdAt: '2026-11-01T12:00:00Z' }
}

function event(id: string, baitSiteId: string, type: BaitSiteEventType, occurredAt: HistoryInstant, speciesId: string | null = null): LocalEvent {
  return { id, projectId: P, baitSiteId, type, occurredAt, speciesId, identifiedEventId: null, recordedAt: '2026-11-20T12:00:00Z' }
}

function identified(id: string, baitSiteId: string, captureId: string, speciesId: string, occurredAt: HistoryInstant): LocalEvent {
  return { ...event(id, baitSiteId, 'IDENTIFIED', occurredAt, speciesId), identifiedEventId: captureId }
}

/** The project's sites as the merge shows them: these confirmed events and these queue items, in seq order. */
function sitesWith(events: readonly LocalEvent[], payloads: readonly QueuePayload[] = []): readonly BaitSiteView[] {
  const ids = [...new Set(events.map((candidate) => candidate.baitSiteId))]
  const queue: QueueItem[] = payloads.map((payload, index) => ({ seq: index + 1, payload, rejection: null }))
  return mergeProject({ project: null, baitSites: ids.map(site), events, species: [], queue }).baitSites
}

function recordEvent(baitSiteId: string, eventId: string, type: BaitSiteEventType, occurredAt: HistoryInstant): QueuePayload {
  return { kind: 'recordEvent', projectId: P, baitSiteId, eventId, type, occurredAt, speciesId: null, identifiedEventId: null }
}

/** One site in each valid status, and one with an invalid history (a LOST right after the INSTALLED). */
const EVERY_STATUS: readonly LocalEvent[] = [
  event('a-1', 's-armed', 'INSTALLED', day(1)),
  event('b-1', 's-active', 'INSTALLED', day(1)),
  event('b-2', 's-active', 'ACTIVITY', day(2)),
  event('c-1', 's-captured', 'INSTALLED', day(1)),
  event('c-2', 's-captured', 'CAPTURED', day(2)),
  event('d-1', 's-lost', 'INSTALLED', day(1)),
  event('d-2', 's-lost', 'CAPTURED', day(2)),
  event('d-3', 's-lost', 'LOST', day(3)),
  event('e-1', 's-empty', 'INSTALLED', day(1)),
  event('e-2', 's-empty', 'REMOVED', day(2)),
  event('f-1', 's-invalid', 'INSTALLED', day(1)),
  event('f-2', 's-invalid', 'LOST', day(2)),
]

describe('projectStats', () => {
  test('(k1) installed: ARMED, ACTIVE, CAPTURED and LOST; not EMPTY, not an invalid history', () => {
    const sites = sitesWith(EVERY_STATUS)
    expect(sites.find((candidate) => candidate.id === 's-invalid')?.replay.valid).toBe(false)

    expect(projectStats(sites).installed).toBe(4)
  })

  test('(k2) byStatus: each valid status once; the invalid history in none', () => {
    expect(projectStats(sitesWith(EVERY_STATUS)).byStatus).toEqual({ EMPTY: 1, ARMED: 1, ACTIVE: 1, CAPTURED: 1, LOST: 1 })
  })

  test('no site: every number 0, no species', () => {
    expect(projectStats([])).toEqual({
      installed: 0,
      byStatus: { EMPTY: 0, ARMED: 0, ACTIVE: 0, CAPTURED: 0, LOST: 0 },
      captures: 0,
      capturesBySpecies: [],
    })
  })

  test('(k3) captures: a closed cycle\'s and a pending one count; one hidden by a pending void does not', () => {
    const sites = sitesWith(
      [
        // A cycle closed by its collection, then a new one.
        event('a-1', 's-1', 'INSTALLED', day(1)),
        event('a-2', 's-1', 'CAPTURED', day(2)),
        event('a-3', 's-1', 'COLLECTED', day(3)),
        event('a-4', 's-1', 'INSTALLED', day(4)),
        // A capture whose void is still in the queue.
        event('b-1', 's-2', 'INSTALLED', day(1)),
        event('b-2', 's-2', 'CAPTURED', day(2)),
      ],
      [
        // A capture still in the queue, in the new cycle.
        recordEvent('s-1', 'a-5', 'CAPTURED', day(5)),
        { kind: 'voidEvent', projectId: P, baitSiteId: 's-2', eventId: 'b-2' },
      ],
    )
    expect(sites[0]?.events.find((candidate) => candidate.id === 'a-5')?.pending).toBe(true)

    expect(projectStats(sites).captures).toBe(2)
  })

  test('(k4) capturesBySpecies: by the species that counts, first-seen order; no species under null', () => {
    const sites = sitesWith([
      // Recorded as sp-manda, identified later as sp-jatai: counts as sp-jatai.
      event('a-1', 's-1', 'INSTALLED', day(1)),
      event('a-2', 's-1', 'CAPTURED', day(2), 'sp-manda'),
      identified('a-3', 's-1', 'a-2', 'sp-jatai', day(3)),
      event('a-4', 's-1', 'COLLECTED', day(4)),
      // With no species, never identified.
      event('b-1', 's-2', 'INSTALLED', day(1)),
      event('b-2', 's-2', 'CAPTURED', day(2)),
      // Its own species.
      event('c-1', 's-3', 'INSTALLED', day(1)),
      event('c-2', 's-3', 'CAPTURED', day(2), 'sp-manda'),
      event('d-1', 's-4', 'INSTALLED', day(1)),
      event('d-2', 's-4', 'CAPTURED', day(2), 'sp-jatai'),
    ])

    expect(projectStats(sites).capturesBySpecies).toEqual([
      { speciesId: 'sp-jatai', count: 2 },
      { speciesId: null, count: 1 },
      { speciesId: 'sp-manda', count: 1 },
    ])
  })
})
