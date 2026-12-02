import { describe, expect, test } from 'vitest'
import { isUsableReading } from './geoReading'
import type { GeoReading } from './ports'

function reading(accuracyM: number, latitude = -27.1, longitude = -49.1): GeoReading {
  return { latitude, longitude, accuracyM }
}

describe('isUsableReading', () => {
  test.each<[string, GeoReading, boolean]>([
    ['a normal reading', reading(8), true],
    ['the coordinate limits', reading(8, -90, 180), true],
    ['the other limits', reading(8, 90, -180), true],
    ['a fraction of a metre', reading(0.5), true],
    ['accuracy 0', reading(0), false],
    ['negative accuracy', reading(-5), false],
    ['NaN accuracy', reading(Number.NaN), false],
    ['Infinity accuracy', reading(Number.POSITIVE_INFINITY), false],
    ['latitude 91', reading(8, 91), false],
    ['latitude -91', reading(8, -91), false],
    ['longitude -181', reading(8, -27.1, -181), false],
    ['longitude 181', reading(8, -27.1, 181), false],
    ['NaN latitude', reading(8, Number.NaN), false],
    ['NaN longitude', reading(8, -27.1, Number.NaN), false],
    ['Infinity latitude', reading(8, Number.POSITIVE_INFINITY), false],
  ])('%s', (_name, input, expected) => {
    expect(isUsableReading(input)).toBe(expected)
  })
})
