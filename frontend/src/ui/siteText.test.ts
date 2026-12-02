import { describe, expect, test } from 'vitest'
import type { BaitSiteEventType } from '../core/baitSiteStateMachine'
import { toHistoryInstant, type HistoryInstant } from '../core/historyOrder'
import { mergeProject, type BaitSiteView, type EventView } from '../core/localMerge'
import type { LocalEvent, LocalSpecies, QueueItem } from '../core/localStore'
import { eventLines, eventSummary, siteSummary } from './siteText'

const P = 'p-1'
const JATAI: LocalSpecies = { id: 'sp-jatai', scientificName: 'Tetragonisca angustula', commonName: 'Jataí' }

/** A local date and time as a history instant: the expected texts hold in any time zone. */
function local(day: number, hour = 10, minute = 0): HistoryInstant {
  const instant = toHistoryInstant(new Date(2026, 10, day, hour, minute).toISOString())
  if (instant === null) throw new Error('not an instant')
  return instant
}

function event(id: string, type: BaitSiteEventType, occurredAt: HistoryInstant, speciesId: string | null = null): LocalEvent {
  return { id, projectId: P, baitSiteId: 's-1', type, occurredAt, speciesId, identifiedEventId: null, recordedAt: '2026-11-20T12:00:00Z' }
}

/** Site s-1 as the merge shows it: these confirmed events, and these queue items. */
function siteWith(events: readonly LocalEvent[], queue: readonly QueueItem[] = []): BaitSiteView {
  const [site] = mergeProject({
    project: null,
    baitSites: [
      { id: 's-1', projectId: P, name: 'Isca 1', latitude: -27.1, longitude: -49.1, locationAccuracyM: 5, createdAt: '2026-11-01T12:00:00Z' },
    ],
    events,
    species: [JATAI],
    queue,
  }).baitSites
  if (site === undefined) throw new Error('no bait site')
  return site
}

function eventOf(site: BaitSiteView, id: string): EventView {
  const found = site.events.find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`no event ${id}`)
  return found
}

const INSTALLED = event('e-1', 'INSTALLED', local(3))
const CAPTURE = event('e-2', 'CAPTURED', local(10, 15, 30), JATAI.id)

describe('siteSummary', () => {
  test('a capture followed by an inspection: "desde" is the capture date (AA12)', () => {
    const site = siteWith([INSTALLED, CAPTURE, event('e-3', 'INSPECTED', local(12))])

    expect(siteSummary(site)).toBe('Capturada · desde 10/11')
  })

  test('a pending event: no pending mark (AA11)', () => {
    const site = siteWith(
      [INSTALLED],
      [
        {
          seq: 1,
          rejection: null,
          payload: {
            kind: 'recordEvent',
            projectId: P,
            baitSiteId: 's-1',
            eventId: 'e-2',
            type: 'ACTIVITY',
            occurredAt: local(5),
            speciesId: null,
            identifiedEventId: null,
          },
        },
      ],
    )

    expect(site.events.at(-1)?.pending).toBe(true)
    expect(siteSummary(site)).toBe('Com atividade · desde 05/11')
  })
})

describe('eventLines and eventSummary', () => {
  test('a capture with a species: the type, then the date and time and the species', () => {
    const site = siteWith([INSTALLED, CAPTURE])

    expect(eventLines(site, eventOf(site, 'e-2'), [JATAI])).toEqual({ title: 'Captura', detail: '10/11, 15:30 · Jataí' })
  })

  test('an identification: the species, then the capture it refers to', () => {
    const site = siteWith([
      INSTALLED,
      event('e-2', 'CAPTURED', local(10, 15, 30)),
      { ...event('e-3', 'IDENTIFIED', local(17, 19, 30), JATAI.id), identifiedEventId: 'e-2' },
    ])

    expect(eventLines(site, eventOf(site, 'e-3'), [JATAI])).toEqual({
      title: 'Identificação',
      detail: '17/11, 19:30 · Jataí · captura de 10/11',
    })
  })

  test.each(['e-1', 'e-2', 'e-3'])('eventSummary is title · detail, with no pending mark: %s', (id) => {
    const site = siteWith(
      [INSTALLED, CAPTURE],
      [
        {
          seq: 1,
          rejection: null,
          payload: {
            kind: 'recordEvent',
            projectId: P,
            baitSiteId: 's-1',
            eventId: 'e-3',
            type: 'INSPECTED',
            occurredAt: local(12, 8),
            speciesId: null,
            identifiedEventId: null,
          },
        },
      ],
    )
    const shown = eventOf(site, id)
    const { title, detail } = eventLines(site, shown, [JATAI])

    expect(eventSummary(site, shown, [JATAI])).toBe(`${title} · ${detail}`)
    expect(eventSummary(site, shown, [JATAI])).not.toContain('aguardando envio')
  })
})
