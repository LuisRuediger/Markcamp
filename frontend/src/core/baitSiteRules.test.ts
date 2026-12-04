import { describe, expect, test } from 'vitest'
import { BAIT_SITE_EVENT_TYPES, replay, statusAfter, type BaitSiteEventType } from './baitSiteStateMachine'
import {
  checkNewEvent,
  checkVoid,
  effectiveSpeciesId,
  isIdentified,
  recordableEventTypes,
  statusSince,
  suggestBaitSiteName,
} from './baitSiteRules'
import { toHistoryInstant, type HistoryInstant } from './historyOrder'
import { mergeProject, type BaitSiteView } from './localMerge'
import type { LocalEvent, QueueItem } from './localStore'

const P = 'p-1'

function instant(value: string): HistoryInstant {
  const result = toHistoryInstant(value)
  if (result === null) throw new Error(`not an instant: ${value}`)
  return result
}

const day = (n: number): HistoryInstant => instant(`2026-11-${String(n).padStart(2, '0')}T10:00:00Z`)

function event(id: string, type: BaitSiteEventType, occurredAt: HistoryInstant): LocalEvent {
  return {
    id,
    projectId: P,
    baitSiteId: 's-1',
    type,
    occurredAt,
    speciesId: null,
    identifiedEventId: null,
    recordedAt: '2026-11-20T12:00:00Z',
  }
}

function captured(id: string, occurredAt: HistoryInstant, speciesId: string | null): LocalEvent {
  return { ...event(id, 'CAPTURED', occurredAt), speciesId }
}

function identified(id: string, captureId: string, speciesId: string, occurredAt: HistoryInstant): LocalEvent {
  return { ...event(id, 'IDENTIFIED', occurredAt), speciesId, identifiedEventId: captureId }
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

describe('suggestBaitSiteName', () => {
  test.each<[string, readonly string[], string]>([
    ['no names', [], 'Isca 1'],
    ['highest + 1, not count + 1', ['Isca 1', 'Isca 5'], 'Isca 6'],
    ['other names do not count', ['Árvore', 'Isca 2'], 'Isca 3'],
    ['lowercase is ignored', ['isca 7'], 'Isca 1'],
    ['a suffix is ignored', ['Isca 7a'], 'Isca 1'],
    ['two spaces are ignored', ['Isca  7'], 'Isca 1'],
    ['a full-width digit is ignored', ['Isca ７'], 'Isca 1'],
    ['a leading space is ignored', [' Isca 7'], 'Isca 1'],
    ['"Isca 0" counts as 0', ['Isca 0'], 'Isca 1'],
    ['nine digits count', ['Isca 999999999'], 'Isca 1000000000'],
    ['a 10-digit number is ignored', ['Isca 1234567890', 'Isca 4'], 'Isca 5'],
    ['leading zeros read as the number', ['Isca 007'], 'Isca 8'],
  ])('%s', (_name, names, expected) => {
    expect(suggestBaitSiteName(names)).toBe(expected)
  })
})

describe('statusSince (decision AA12 of slice F5-2a)', () => {
  const installed = event('e-1', 'INSTALLED', day(1))
  const queued = (seq: number, payload: QueueItem['payload']): QueueItem => ({ seq, payload, rejection: null })

  test('the installation only: its date', () => {
    expect(statusSince(siteWith([installed]))).toBe(day(1))
  })

  test('a capture then an inspection: the capture date', () => {
    const site = siteWith([installed, captured('e-2', day(2), null), event('e-3', 'INSPECTED', day(3))])

    expect(statusSince(site)).toBe(day(2))
  })

  test('a capture then an identification: the capture date', () => {
    const site = siteWith([installed, captured('e-2', day(2), null), identified('e-3', 'e-2', 'sp-a', day(3))])

    expect(statusSince(site)).toBe(day(2))
  })

  test('nothing left (every event voided): null', () => {
    const site = siteWith([installed], [queued(1, { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-1' })])

    expect(site.events).toEqual([])
    expect(statusSince(site)).toBeNull()
  })

  test('a pending status-changing event counts', () => {
    const site = siteWith(
      [installed],
      [
        queued(1, {
          kind: 'recordEvent',
          projectId: P,
          baitSiteId: 's-1',
          eventId: 'e-2',
          type: 'ACTIVITY',
          occurredAt: day(4),
          speciesId: null,
          identifiedEventId: null,
        }),
      ],
    )

    expect(site.events.at(-1)?.pending).toBe(true)
    expect(statusSince(site)).toBe(day(4))
  })
})

describe('effectiveSpeciesId (ADR 0005, derived rule 4)', () => {
  const installed = event('e-1', 'INSTALLED', day(1))

  /** The capture with this id, as the merge shows it. */
  function captureOf(site: BaitSiteView, id: string) {
    const found = site.events.find((candidate) => candidate.id === id)
    if (found === undefined) throw new Error(`no event ${id}`)
    return found
  }

  test('a capture without species and no identification: null', () => {
    const site = siteWith([installed, captured('e-2', day(2), null)])

    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBeNull()
  })

  test('a capture with its own species and no identification: its own', () => {
    const site = siteWith([installed, captured('e-2', day(2), 'sp-own')])

    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBe('sp-own')
  })

  test('one identification: its species, over the capture own', () => {
    const site = siteWith([installed, captured('e-2', day(2), 'sp-own'), identified('e-3', 'e-2', 'sp-a', day(3))])

    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBe('sp-a')
  })

  test('two identifications of the same capture: the later by history order, not by array position', () => {
    const site = siteWith([
      installed,
      captured('e-2', day(2), null),
      identified('e-3', 'e-2', 'sp-early', day(3)),
      identified('e-4', 'e-2', 'sp-late', day(4)),
    ])
    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBe('sp-late')

    // The same events in reverse array order: the later identification comes first.
    const reversed: BaitSiteView = { ...site, events: site.events.toReversed() }
    expect(reversed.events.findIndex((candidate) => candidate.id === 'e-4')).toBeLessThan(
      reversed.events.findIndex((candidate) => candidate.id === 'e-3'),
    )
    expect(effectiveSpeciesId(reversed, captureOf(reversed, 'e-2'))).toBe('sp-late')
  })

  test('the same occurredAt: the id decides, like the history order', () => {
    const site = siteWith([
      installed,
      captured('e-2', day(2), null),
      identified('e-4', 'e-2', 'sp-by-id', day(3)),
      identified('e-3', 'e-2', 'sp-other', day(3)),
    ])

    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBe('sp-by-id')
    expect(effectiveSpeciesId({ ...site, events: site.events.toReversed() }, captureOf(site, 'e-2'))).toBe('sp-by-id')
  })

  test('an identification of another capture does not count', () => {
    const site = siteWith([
      installed,
      captured('e-2', day(2), 'sp-first'),
      event('e-3', 'LOST', day(3)),
      captured('e-4', day(4), null),
      identified('e-5', 'e-2', 'sp-a', day(5)),
    ])

    expect(effectiveSpeciesId(site, captureOf(site, 'e-4'))).toBeNull()
    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBe('sp-a')
  })

  test('a voided identification (pending void) does not count: the capture own is back', () => {
    const site = siteWith(
      [installed, captured('e-2', day(2), 'sp-own'), identified('e-3', 'e-2', 'sp-a', day(3))],
      [{ seq: 1, payload: { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-3' }, rejection: null }],
    )

    expect(effectiveSpeciesId(site, captureOf(site, 'e-2'))).toBe('sp-own')
  })

  test('a non-CAPTURED event: its own speciesId', () => {
    const site = siteWith([installed, captured('e-2', day(2), null), identified('e-3', 'e-2', 'sp-a', day(3))])

    expect(effectiveSpeciesId(site, captureOf(site, 'e-1'))).toBeNull()
    expect(effectiveSpeciesId(site, captureOf(site, 'e-3'))).toBe('sp-a')
    // Even an IDENTIFIED pointing to it (impossible in a valid history) is not followed.
    const odd = siteWith([installed, identified('e-9', 'e-1', 'sp-x', day(2))])
    expect(effectiveSpeciesId(odd, captureOf(odd, 'e-1'))).toBeNull()
  })
})

describe('isIdentified (decision N1-b of slice F3-3b)', () => {
  const installed = event('e-1', 'INSTALLED', day(1))

  /** The event with this id, as the merge shows it. */
  function eventOf(site: BaitSiteView, id: string) {
    const found = site.events.find((candidate) => candidate.id === id)
    if (found === undefined) throw new Error(`no event ${id}`)
    return found
  }

  test('no identification: false', () => {
    const site = siteWith([installed, captured('e-2', day(2), 'sp-own')])

    expect(isIdentified(site, eventOf(site, 'e-2'))).toBe(false)
  })

  test('one identification: true', () => {
    const site = siteWith([installed, captured('e-2', day(2), null), identified('e-3', 'e-2', 'sp-a', day(3))])

    expect(isIdentified(site, eventOf(site, 'e-2'))).toBe(true)
  })

  test('an identification of another capture: false for this one', () => {
    const site = siteWith([
      installed,
      captured('e-2', day(2), null),
      event('e-3', 'LOST', day(3)),
      captured('e-4', day(4), null),
      identified('e-5', 'e-2', 'sp-a', day(5)),
    ])

    expect(isIdentified(site, eventOf(site, 'e-4'))).toBe(false)
    expect(isIdentified(site, eventOf(site, 'e-2'))).toBe(true)
  })

  test('a pending identification: true', () => {
    const site = siteWith(
      [installed, captured('e-2', day(2), null)],
      [
        {
          seq: 1,
          payload: {
            kind: 'recordEvent',
            projectId: P,
            baitSiteId: 's-1',
            eventId: 'e-3',
            type: 'IDENTIFIED',
            occurredAt: day(3),
            speciesId: 'sp-a',
            identifiedEventId: 'e-2',
          },
          rejection: null,
        },
      ],
    )
    // Guards the case: the identification is in the view, and only as pending.
    expect(eventOf(site, 'e-3').pending).toBe(true)

    expect(isIdentified(site, eventOf(site, 'e-2'))).toBe(true)
  })

  test('the identification with a pending void: false', () => {
    const site = siteWith(
      [installed, captured('e-2', day(2), null), identified('e-3', 'e-2', 'sp-a', day(3))],
      [{ seq: 1, payload: { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-3' }, rejection: null }],
    )

    expect(isIdentified(site, eventOf(site, 'e-2'))).toBe(false)
  })
})

describe('recordableEventTypes (ADR 0005, "Allowed when the status is", without IDENTIFIED)', () => {
  const installed = event('e-1', 'INSTALLED', day(1))
  const capture = event('e-3', 'CAPTURED', day(3))
  const voidOfInstalled: QueueItem = { seq: 1, payload: { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-1' }, rejection: null }

  test.each<[string, BaitSiteView, readonly BaitSiteEventType[]]>([
    ['EMPTY after every event was voided', siteWith([installed], [voidOfInstalled]), ['INSTALLED']],
    ['ARMED', siteWith([installed]), ['ACTIVITY', 'CAPTURED', 'REMOVED', 'INSPECTED']],
    ['ACTIVE', siteWith([installed, event('e-2', 'ACTIVITY', day(2))]), ['ACTIVITY', 'CAPTURED', 'REMOVED', 'INSPECTED']],
    ['CAPTURED', siteWith([installed, capture]), ['LOST', 'COLLECTED', 'INSPECTED']],
    ['LOST', siteWith([installed, capture, event('e-4', 'LOST', day(4))]), ['INSTALLED', 'CAPTURED', 'REMOVED', 'INSPECTED']],
    ['EMPTY after a collected capture', siteWith([installed, capture, event('e-4', 'COLLECTED', day(4))]), ['INSTALLED']],
    ['EMPTY after a removal', siteWith([installed, event('e-2', 'REMOVED', day(2))]), ['INSTALLED']],
    [
      'ARMED again, with an identified capture in an earlier cycle',
      siteWith([installed, capture, identified('e-4', 'e-3', 'sp-a', day(4)), event('e-5', 'COLLECTED', day(5)), event('e-6', 'INSTALLED', day(6))]),
      ['ACTIVITY', 'CAPTURED', 'REMOVED', 'INSPECTED'],
    ],
  ])('%s', (_name, site, expected) => {
    expect(site.replay.valid).toBe(true)
    expect(recordableEventTypes(site)).toEqual(expected)
  })

  test('never IDENTIFIED, with or without a capture to point to', () => {
    const sites = [
      siteWith([installed]),
      siteWith([installed, capture]),
      siteWith([installed, capture, event('e-4', 'LOST', day(4))]),
      siteWith([installed, capture, event('e-4', 'COLLECTED', day(4))]),
    ]
    for (const site of sites) {
      expect(recordableEventTypes(site)).not.toContain('IDENTIFIED')
    }
  })

  test('empty when the history does not replay', () => {
    const invalid = siteWith([installed, event('e-2', 'LOST', day(2))])

    expect(invalid.replay.valid).toBe(false)
    expect(recordableEventTypes(invalid)).toEqual([])
  })
})

describe('checkNewEvent and checkVoid', () => {
  const site = siteWith([event('e-1', 'INSTALLED', day(1)), event('e-3', 'CAPTURED', day(3))])

  test('checkNewEvent places the event by history order', () => {
    expect(checkNewEvent(site, { id: 'n', type: 'ACTIVITY', identifiedEventId: null, occurredAt: day(2) })).toEqual({ kind: 'ok' })
    expect(checkNewEvent(site, { id: 'n', type: 'ACTIVITY', identifiedEventId: null, occurredAt: day(4) })).toMatchObject({
      kind: 'invalidSequence',
    })
  })

  describe('(r1) the reason of a refusal (decision DD3 of slice F5-2b)', () => {
    const newEvent = (type: BaitSiteEventType, occurredAt: HistoryInstant) => ({ id: 'n', type, identifiedEventId: null, occurredAt })

    test('a capture dated before the INSTALLED: before the installation, with its date', () => {
      const armed = siteWith([event('e-1', 'INSTALLED', day(3))])

      expect(checkNewEvent(armed, newEvent('CAPTURED', day(1)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'beforeInstallation', installedAt: day(3) },
      })
    })

    test('a capture dated before the first INSTALLED of a site installed again: the first one\'s date', () => {
      const again = siteWith([
        event('e-1', 'INSTALLED', day(3)),
        event('e-2', 'REMOVED', day(4)),
        event('e-3', 'INSTALLED', day(6)),
      ])

      expect(checkNewEvent(again, newEvent('CAPTURED', day(1)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'beforeInstallation', installedAt: day(3) },
      })
    })

    test('a capture dated after a COLLECTED: not allowed, EMPTY since the COLLECTED', () => {
      const collected = siteWith([
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'CAPTURED', day(2)),
        event('e-3', 'COLLECTED', day(3)),
      ])

      expect(checkNewEvent(collected, newEvent('CAPTURED', day(4)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'notAllowed', status: 'EMPTY', since: day(3) },
      })
    })

    test('a LOST dated between the INSTALLED and a later CAPTURED: not allowed, ARMED since the INSTALLED', () => {
      expect(checkNewEvent(site, newEvent('LOST', day(2)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'notAllowed', status: 'ARMED', since: day(1) },
      })
    })

    test('an INSPECTED between: the "since" skips it (it changes no status)', () => {
      const inspected = siteWith([
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'INSPECTED', day(2)),
        event('e-3', 'CAPTURED', day(4)),
      ])

      expect(checkNewEvent(inspected, newEvent('LOST', day(3)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'notAllowed', status: 'ARMED', since: day(1) },
      })
    })

    test('a COLLECTED between a CAPTURED and a later LOST: breaks a later event, the LOST', () => {
      const lost = siteWith([
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'CAPTURED', day(2)),
        event('e-3', 'LOST', day(5)),
      ])

      expect(checkNewEvent(lost, newEvent('COLLECTED', day(3)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'breaksLater', type: 'LOST', occurredAt: day(5) },
      })
    })

    test('a capture between a REMOVED and the second INSTALLED: not allowed, EMPTY since the REMOVED', () => {
      const again = siteWith([
        event('e-1', 'INSTALLED', day(1)),
        event('e-2', 'REMOVED', day(2)),
        event('e-3', 'INSTALLED', day(5)),
      ])

      expect(checkNewEvent(again, newEvent('CAPTURED', day(3)))).toEqual({
        kind: 'invalidSequence',
        reason: { kind: 'notAllowed', status: 'EMPTY', since: day(2) },
      })
    })

    test('an invalid site history: the plain refusal, no reason', () => {
      const invalid = siteWith([event('e-1', 'INSTALLED', day(1)), event('e-2', 'LOST', day(2))])

      expect(checkNewEvent(invalid, newEvent('INSPECTED', day(3)))).toEqual({ kind: 'invalidSequence', reason: null })
    })

    test('a site with every event voided: the plain refusal (no installation to name)', () => {
      const empty = siteWith([])

      expect(checkNewEvent(empty, newEvent('INSPECTED', day(3)))).toEqual({ kind: 'invalidSequence', reason: null })
    })
  })

  // (t3) of the fixes of slice F5-2c. The breaksLater text says the later event "cannot come
  // right after" the new one, which holds only if the later event that breaks always finds the
  // site in the status the new event leaves. Checked over every small valid history.
  test('(t3) breaksLater: the events before the later one always end in statusAfter(the new type)', () => {
    const changing = BAIT_SITE_EVENT_TYPES.filter((type) => statusAfter(type) !== null)
    const recordable = BAIT_SITE_EVENT_TYPES.filter((type) => type !== 'IDENTIFIED')

    // Every sequence of status-changing types starting with INSTALLED, 1 to 4 events, each
    // without an INSPECTED and with one at every place after the first; kept when it replays.
    const shapes: BaitSiteEventType[][] = []
    const grow = (types: BaitSiteEventType[]) => {
      shapes.push(types)
      if (types.length < 4) for (const next of changing) grow([...types, next])
    }
    grow(['INSTALLED'])
    const histories: BaitSiteEventType[][] = []
    for (const types of shapes) {
      for (const candidate of [types, ...types.map((_, at) => types.toSpliced(at + 1, 0, 'INSPECTED'))]) {
        const replayed = replay(candidate.map((type, index) => ({ id: `e-${index}`, type, identifiedEventId: null })))
        if (replayed.valid) histories.push(candidate)
      }
    }

    let insertions = 0
    let breaksLater = 0
    for (const types of histories) {
      // The history's events on even days; the new event on the odd day before each, or after the last.
      const events = types.map((type, index) => event(`e-${index}`, type, day(2 * index + 2)))
      const site = siteWith(events)
      expect(site.replay.valid).toBe(true)
      for (const type of recordable) {
        for (let gap = 0; gap <= events.length; gap++) {
          insertions++
          const newEvent = { id: 'n', type, identifiedEventId: null, occurredAt: day(2 * gap + 1) }
          const check = checkNewEvent(site, newEvent)
          const reason = check.kind === 'invalidSequence' ? check.reason : null
          if (reason?.kind !== 'breaksLater') continue
          breaksLater++
          const sorted = [...events.slice(0, gap), newEvent, ...events.slice(gap)]
          const later = sorted.findIndex((candidate) => candidate.occurredAt === reason.occurredAt)
          expect(later).toBeGreaterThan(gap)
          const before = replay(sorted.slice(0, later))
          expect(before, `${types.join(',')} + ${type} at ${gap}`).toEqual({ valid: true, status: statusAfter(type) })
        }
      }
    }
    expect(histories.length).toBeGreaterThan(0)
    expect(insertions).toBeGreaterThan(0)
    expect(breaksLater).toBeGreaterThan(0)
  })

  test("checkVoid: 'ok', 'invalidSequence' and 'notFound'", () => {
    expect(checkVoid(site, 'e-3')).toBe('ok')
    expect(checkVoid(site, 'e-1')).toBe('invalidSequence')
    expect(checkVoid(site, 'e-9')).toBe('notFound')
  })
})
