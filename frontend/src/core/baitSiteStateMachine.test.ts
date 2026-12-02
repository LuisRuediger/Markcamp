import { expect, test } from 'vitest'
import { BAIT_SITE_EVENT_TYPES, replay, statusAfter, type BaitSiteEventType, type BaitSiteStatus } from './baitSiteStateMachine'

// The cases file (contract/baitSiteStateMachine.contract.test.ts) is the main test.
// These cover only what its format cannot express.

test('IDENTIFIED is matched by id, not by position: identify the first of two captures', () => {
  const result = replay([
    { id: 'installed', type: 'INSTALLED', identifiedEventId: null },
    { id: 'capture-1', type: 'CAPTURED', identifiedEventId: null },
    { id: 'lost', type: 'LOST', identifiedEventId: null },
    { id: 'capture-2', type: 'CAPTURED', identifiedEventId: null },
    { id: 'identified', type: 'IDENTIFIED', identifiedEventId: 'capture-1' },
  ])

  expect(result).toEqual({ valid: true, status: 'CAPTURED' })
})

test('IDENTIFIED with no target is invalid', () => {
  const result = replay([
    { id: 'installed', type: 'INSTALLED', identifiedEventId: null },
    { id: 'capture', type: 'CAPTURED', identifiedEventId: null },
    { id: 'identified', type: 'IDENTIFIED', identifiedEventId: null },
  ])

  expect(result).toEqual({ valid: false, firstInvalidIndex: 2 })
})

// "Status after" in ADR 0005, one row per type, written out from the ADR (not read from the code).
const STATUS_AFTER_CASES: [BaitSiteEventType, BaitSiteStatus | null][] = [
  ['INSTALLED', 'ARMED'],
  ['ACTIVITY', 'ACTIVE'],
  ['CAPTURED', 'CAPTURED'],
  ['LOST', 'LOST'],
  ['COLLECTED', 'EMPTY'],
  ['REMOVED', 'EMPTY'],
  ['INSPECTED', null],
  ['IDENTIFIED', null],
]

test.each(STATUS_AFTER_CASES)('statusAfter(%s) is %s', (type, expected) => {
  expect(statusAfter(type)).toBe(expected)
})

test('statusAfter: the cases above cover every event type', () => {
  expect(STATUS_AFTER_CASES.map(([type]) => type)).toEqual([...BAIT_SITE_EVENT_TYPES])
})
