import { describe, expect, test } from 'vitest'
import { cyclesOf, lastCapture, type BaitSiteCycle } from './baitSiteCycles'
import { BAIT_SITE_EVENT_TYPES, replay, statusAfter, type BaitSiteEventType } from './baitSiteStateMachine'
import { toHistoryInstant, type HistoryInstant } from './historyOrder'
import { mergeProject, type BaitSiteView, type EventView } from './localMerge'
import type { LocalEvent, QueueItem } from './localStore'

const P = 'p-1'

function instant(value: string): HistoryInstant {
  const result = toHistoryInstant(value)
  if (result === null) throw new Error(`not an instant: ${value}`)
  return result
}

const day = (n: number): HistoryInstant => instant(`2026-11-${String(n).padStart(2, '0')}T10:00:00Z`)

function event(id: string, type: BaitSiteEventType, occurredAt: HistoryInstant): LocalEvent {
  return { id, projectId: P, baitSiteId: 's-1', type, occurredAt, speciesId: null, identifiedEventId: null, recordedAt: '2026-11-20T12:00:00Z' }
}

function identified(id: string, captureId: string, occurredAt: HistoryInstant): LocalEvent {
  return { ...event(id, 'IDENTIFIED', occurredAt), speciesId: 'sp-jatai', identifiedEventId: captureId }
}

/** Site s-1 as the merge shows it: these confirmed events, and these queue items. */
function siteWith(events: readonly LocalEvent[], queue: readonly QueueItem[] = []): BaitSiteView {
  const [site] = mergeProject({
    project: null,
    baitSites: [
      { id: 's-1', projectId: P, name: 'Ipe tree', latitude: -27.1, longitude: -49.1, locationAccuracyM: 5, createdAt: '2026-11-01T12:00:00Z' },
    ],
    events,
    species: [],
    queue,
  }).baitSites
  if (site === undefined) throw new Error('no bait site')
  return site
}

/** Each cycle as its event ids and its end's id (null while open). */
function shape(cycles: readonly BaitSiteCycle[] | null) {
  return cycles?.map((cycle) => ({ ids: cycle.events.map((candidate) => candidate.id), end: cycle.end?.id ?? null })) ?? null
}

describe('cyclesOf', () => {
  test('(c1) no events: no cycle', () => {
    const site = siteWith([event('e-1', 'INSTALLED', day(1))], [
      { seq: 1, payload: { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-1' }, rejection: null },
    ])

    expect(site.events).toEqual([])
    expect(cyclesOf(site)).toEqual([])
  })

  test.each<[string, LocalEvent[], ReturnType<typeof shape>]>([
    [
      'one open cycle',
      [event('e-1', 'INSTALLED', day(1)), event('e-2', 'ACTIVITY', day(2)), event('e-3', 'CAPTURED', day(3))],
      [{ ids: ['e-1', 'e-2', 'e-3'], end: null }],
    ],
    [
      'closed by COLLECTED',
      [event('e-1', 'INSTALLED', day(1)), event('e-2', 'CAPTURED', day(2)), event('e-3', 'INSPECTED', day(3)), event('e-4', 'COLLECTED', day(4))],
      [{ ids: ['e-1', 'e-2', 'e-3', 'e-4'], end: 'e-4' }],
    ],
    [
      'closed by REMOVED',
      [event('e-1', 'INSTALLED', day(1)), event('e-2', 'REMOVED', day(2))],
      [{ ids: ['e-1', 'e-2'], end: 'e-2' }],
    ],
    [
      'a LOST alone does not close it',
      [event('e-1', 'INSTALLED', day(1)), event('e-2', 'CAPTURED', day(2)), event('e-3', 'LOST', day(3))],
      [{ ids: ['e-1', 'e-2', 'e-3'], end: null }],
    ],
    [
      'an INSTALLED after a LOST closes it, ended by that LOST',
      [
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'CAPTURED', day(2)),
        event('e-3', 'LOST', day(3)),
        event('e-4', 'INSTALLED', day(4)),
      ],
      [
        { ids: ['e-1', 'e-2', 'e-3'], end: 'e-3' },
        { ids: ['e-4'], end: null },
      ],
    ],
    [
      'a capture after a loss in the same cycle, then collected: ended by the COLLECTED',
      [
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'CAPTURED', day(2)),
        event('e-3', 'LOST', day(3)),
        event('e-4', 'CAPTURED', day(4)),
        event('e-5', 'COLLECTED', day(5)),
        event('e-6', 'INSTALLED', day(6)),
      ],
      [
        { ids: ['e-1', 'e-2', 'e-3', 'e-4', 'e-5'], end: 'e-5' },
        { ids: ['e-6'], end: null },
      ],
    ],
  ])('(c1) %s', (_name, events, expected) => {
    expect(shape(cyclesOf(siteWith(events)))).toEqual(expected)
  })

  test('(c1) end.type is the type of the event that ended it', () => {
    const cycles = cyclesOf(siteWith([event('e-1', 'INSTALLED', day(1)), event('e-2', 'REMOVED', day(2))]))

    expect(cycles?.[0]?.end?.type).toBe('REMOVED')
    expect(cycles?.[0]?.installed.id).toBe('e-1')
  })

  test('(c2) a late identification is in its capture\'s cycle, last, and not in the next one', () => {
    const cycles = cyclesOf(
      siteWith([
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'CAPTURED', day(2)),
        event('e-3', 'COLLECTED', day(3)),
        event('e-4', 'INSTALLED', day(4)),
        event('e-5', 'ACTIVITY', day(5)),
        identified('e-6', 'e-2', day(6)),
        event('e-7', 'INSPECTED', day(7)),
      ]),
    )

    expect(shape(cycles)).toEqual([
      { ids: ['e-1', 'e-2', 'e-3', 'e-6'], end: 'e-3' },
      { ids: ['e-4', 'e-5', 'e-7'], end: null },
    ])
  })

  test('(c3) a pending IDENTIFIED and a pending INSTALLED are grouped like confirmed ones', () => {
    const site = siteWith(
      [event('e-1', 'INSTALLED', day(1)), event('e-2', 'CAPTURED', day(2)), event('e-3', 'COLLECTED', day(3))],
      [
        {
          seq: 1,
          payload: { kind: 'recordEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-4', type: 'INSTALLED', occurredAt: day(4), speciesId: null, identifiedEventId: null },
          rejection: null,
        },
        {
          seq: 2,
          payload: { kind: 'recordEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-5', type: 'IDENTIFIED', occurredAt: day(5), speciesId: 'sp-jatai', identifiedEventId: 'e-2' },
          rejection: null,
        },
      ],
    )
    expect(site.events.filter((candidate) => candidate.pending).map((candidate) => candidate.id)).toEqual(['e-4', 'e-5'])

    expect(shape(cyclesOf(site))).toEqual([
      { ids: ['e-1', 'e-2', 'e-3', 'e-5'], end: 'e-3' },
      { ids: ['e-4'], end: null },
    ])
  })

  test('(c4) an invalid history: null', () => {
    const site = siteWith([event('e-1', 'INSTALLED', day(1)), event('e-2', 'LOST', day(2)), event('e-3', 'CAPTURED', day(3))])

    expect(site.replay.valid).toBe(false)
    expect(cyclesOf(site)).toBeNull()
  })

  test('(c5) over every small valid history: a partition, each event in its cycle, each end one of the three', () => {
    const changing = BAIT_SITE_EVENT_TYPES.filter((type) => statusAfter(type) !== null)

    // As (t3) of baitSiteRules.test.ts: every sequence of status-changing types starting with
    // INSTALLED, 1 to 5 events, each without an INSPECTED and with one at every place after the
    // first; then, for each capture, an IDENTIFIED of it at every later place. Kept when it replays.
    const shapes: BaitSiteEventType[][] = []
    const grow = (types: BaitSiteEventType[]) => {
      shapes.push(types)
      if (types.length < 5) for (const next of changing) grow([...types, next])
    }
    grow(['INSTALLED'])
    const histories: LocalEvent[][] = []
    for (const types of shapes) {
      for (const candidate of [types, ...types.map((_, at) => types.toSpliced(at + 1, 0, 'INSPECTED'))]) {
        const base = candidate.map((type, index) => ({ id: `e-${index}`, type, identifiedEventId: null as string | null }))
        if (!replay(base).valid) continue
        const variants = [base]
        for (const capture of base.filter((candidate) => candidate.type === 'CAPTURED')) {
          for (let at = base.indexOf(capture) + 1; at <= base.length; at++) {
            variants.push(base.toSpliced(at, 0, { id: 'i', type: 'IDENTIFIED', identifiedEventId: capture.id }))
          }
        }
        for (const variant of variants) {
          if (!replay(variant).valid) continue
          // Days in array order, so history order is array order.
          histories.push(
            variant.map(({ id, type, identifiedEventId }, index) => ({ ...event(id, type, day(index + 1)), identifiedEventId })),
          )
        }
      }
    }

    let closed = 0
    let lateIdentifications = 0
    for (const events of histories) {
      const site = siteWith(events)
      const name = events.map((candidate) => candidate.type).join(',')
      expect(site.replay.valid, name).toBe(true)
      const cycles = cyclesOf(site)
      if (cycles === null) throw new Error(`null for ${name}`)

      // A partition: every event in exactly one cycle, and back in history order they are site.events.
      const all = cycles.flatMap((cycle) => cycle.events)
      const position = (candidate: EventView) => site.events.indexOf(candidate)
      expect(all.toSorted((a, b) => position(a) - position(b)), name).toEqual(site.events)
      expect(new Set(all).size, name).toBe(site.events.length)

      const cycleOf = (candidate: EventView) => cycles.findIndex((cycle) => cycle.events.includes(candidate))
      for (const [index, candidate] of site.events.entries()) {
        const latestInstalled = site.events.slice(0, index + 1).findLast((other) => other.type === 'INSTALLED')
        const byDate = cycles.findIndex((cycle) => cycle.installed === latestInstalled)
        if (candidate.type === 'IDENTIFIED') {
          // In its capture's cycle, whatever its date.
          const capture = site.events.find((other) => other.id === candidate.identifiedEventId)
          if (capture === undefined) throw new Error(`no capture in ${name}`)
          expect(cycleOf(candidate), name).toBe(cycleOf(capture))
          // Late: its date alone would have put it in a later cycle.
          if (byDate !== cycleOf(capture)) lateIdentifications++
        } else {
          // In the cycle of the latest INSTALLED at or before it.
          expect(cycleOf(candidate), name).toBe(byDate)
        }
      }

      // The latest cycle is open exactly when the site has a bait: any status but EMPTY (a LOST
      // leaves it open, a COLLECTED or a REMOVED closes it), read from the replay, not the cycles.
      if (!site.replay.valid) throw new Error(`invalid ${name}`)
      expect(cycles.at(-1)?.end === null, name).toBe(site.replay.status !== 'EMPTY')

      for (const [index, cycle] of cycles.entries()) {
        expect(cycle.events[0], name).toBe(cycle.installed)
        if (cycle.end === null) {
          // Only the last cycle can be open.
          expect(index, name).toBe(cycles.length - 1)
          continue
        }
        closed++
        expect(['COLLECTED', 'REMOVED', 'LOST'], name).toContain(cycle.end.type)
      }
    }
    expect(histories.length).toBeGreaterThan(0)
    expect(closed).toBeGreaterThan(0)
    expect(lateIdentifications).toBeGreaterThan(0)
  })
})

describe('lastCapture', () => {
  test('the last capture of the cycle, or null', () => {
    const cycles = cyclesOf(
      siteWith([
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'CAPTURED', day(2)),
        event('e-3', 'LOST', day(3)),
        event('e-4', 'CAPTURED', day(4)),
        event('e-5', 'COLLECTED', day(5)),
        event('e-6', 'INSTALLED', day(6)),
      ]),
    )

    expect(cycles?.map((cycle) => lastCapture(cycle)?.id ?? null)).toEqual(['e-4', null])
  })
})
