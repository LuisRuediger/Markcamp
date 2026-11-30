import { describe, expect, test } from 'vitest'
import { groupSites, LOOK_PRIORITY, projectAtStackZoom, STACK_DISTANCE_PX, type MapStack } from './mapGroups'
import type { MapMarker, MapMarkerLook } from './mapMarkers'

/** Leaflet's sphere: the radius of EPSG3857. */
const EARTH_RADIUS_M = 6378137
const METRES_PER_DEGREE = (EARTH_RADIUS_M * Math.PI) / 180

const LAT = -27.1
const LNG = -49.1

function marker(id: string, latitude: number, longitude: number, look: MapMarkerLook = 'armed'): MapMarker {
  return { id, latitude, longitude, look, label: `Isca ${id}` }
}

/** A point `metres` north of (LAT, LNG): along a meridian, a degree is the same length everywhere. */
const northOf = (metres: number) => LAT + metres / METRES_PER_DEGREE

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id)

describe('projectAtStackZoom', () => {
  test('Blumenau (-26.92, -49.07): the hand-computed pixel', () => {
    // Zoom 18 with 256 px tiles: the world is 256 × 2^18 = 2^26 = 67108864 px wide.
    // x = 2^26 × (lng / 360 + 0.5) = 67108864 × (-49.07 / 360 + 0.5)
    //   = 67108864 × 0.363694444… = 24407121.0098 px
    // sin(-26.92°) = -0.452745978; ln((1 + sin) / (1 - sin)) = ln(0.547254 / 1.452746) = -0.976297736
    // y = 2^26 × (0.5 - (-0.976297736) / (4π)) = 67108864 × (0.5 + 0.077691305) = 38768207.2422 px
    const { x, y } = projectAtStackZoom(-26.92, -49.07)

    expect(x).toBeCloseTo(24407121.0098, 3)
    expect(y).toBeCloseTo(38768207.2422, 3)
  })
})

describe('groupSites', () => {
  test('no site: nothing; one site: one marker, the same object', () => {
    expect(groupSites([])).toEqual({ markers: [], stacks: [] })

    const only = marker('a', LAT, LNG)
    const result = groupSites([only])
    expect(result.markers).toHaveLength(1)
    expect(result.markers[0]).toBe(only)
    expect(result.stacks).toEqual([])
  })

  test('two sites 10 m apart: one stack', () => {
    const result = groupSites([marker('a', LAT, LNG), marker('b', northOf(10), LNG)])

    expect(result.markers).toEqual([])
    expect(result.stacks.map((stack) => stack.ids)).toEqual([['a', 'b']])
  })

  test('two sites 40 m apart: two markers, the same objects, in view order', () => {
    const a = marker('a', LAT, LNG)
    const b = marker('b', northOf(40), LNG)

    const result = groupSites([a, b])

    expect(result.stacks).toEqual([])
    expect(result.markers).toHaveLength(2)
    expect(result.markers[0]).toBe(a)
    expect(result.markers[1]).toBe(b)
  })

  test('identical coordinates: one stack, drawn at that point', () => {
    const result = groupSites([marker('a', LAT, LNG), marker('b', LAT, LNG), marker('c', LAT, LNG)])

    expect(result.markers).toEqual([])
    const [stack] = result.stacks
    expect(stack?.ids).toEqual(['a', 'b', 'c'])
    expect(stack?.latitude).toBeCloseTo(LAT, 12)
    expect(stack?.longitude).toBeCloseTo(LNG, 12)
  })

  test('a chain A–B 20 m, B–C 20 m: A and B merge first (tie, view order), C is ~30 m from their centre', () => {
    // An exact tie needs exactly equal distances: longitudes that land on whole pixels at zoom
    // 18 (lng = k × 45 / 2^23 gives x = k + 2^25 exactly), on one latitude, so y is the same.
    const lngAtPixel = (px: number) => ((px - 2 ** 25) * 45) / 2 ** 23
    const pxPerMetre = 2 ** 26 / (2 * Math.PI * EARTH_RADIUS_M * Math.cos((LAT * Math.PI) / 180))
    const step = Math.round(20 * pxPerMetre) // 38 px
    const start = Math.round(projectAtStackZoom(LAT, LNG).x)
    expect(projectAtStackZoom(LAT, lngAtPixel(start + step)).x - projectAtStackZoom(LAT, lngAtPixel(start)).x).toBe(step)
    // The centre of A and B is step / 2 from B: C is 1.5 × step = 57 px (~30 m) away, not stacked.
    expect(1.5 * step).toBeGreaterThanOrEqual(STACK_DISTANCE_PX)

    const c = marker('c', LAT, lngAtPixel(start + 2 * step))
    const result = groupSites([marker('a', LAT, lngAtPixel(start)), marker('b', LAT, lngAtPixel(start + step)), c])

    expect(result.stacks.map((stack) => stack.ids)).toEqual([['a', 'b']])
    expect(result.markers).toEqual([c])
  })

  test('property: 100 seeded sites in a 300 m box', () => {
    // A small LCG (Numerical Recipes' constants), so the test is the same on every run.
    let state = 20261130
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
    const lngPerMetre = 1 / (METRES_PER_DEGREE * Math.cos((LAT * Math.PI) / 180))
    const sites = Array.from({ length: 100 }, (_, index) =>
      marker(`s-${index}`, LAT + (next() * 300) / METRES_PER_DEGREE, LNG + next() * 300 * lngPerMetre),
    )

    const { markers, stacks } = groupSites(sites)

    // Every site in exactly one item.
    const placed = [...ids(markers), ...stacks.flatMap((stack) => stack.ids)]
    expect(placed).toHaveLength(100)
    expect(new Set(placed).size).toBe(100)
    // Markers in view order; each stack's ids in view order; stacks by their first member.
    const place = (id: string) => sites.findIndex((site) => site.id === id)
    const ascending = (values: readonly number[]) => values.every((value, index) => index === 0 || (values[index - 1] ?? 0) < value)
    expect(ascending(ids(markers).map(place))).toBe(true)
    for (const stack of stacks) expect(ascending(stack.ids.map(place))).toBe(true)
    expect(ascending(stacks.map((stack) => place(stack.ids[0] ?? '')))).toBe(true)
    // Some stacks and some markers, so the test says something.
    expect(stacks.length).toBeGreaterThan(0)
    expect(markers.length).toBeGreaterThan(0)
    // No two items (markers and where the stacks are drawn) closer than 48 px at zoom 18: the
    // decision's number, not STACK_DISTANCE_PX, so a change of the constant is caught here.
    const points = [...markers, ...stacks].map((item) => projectAtStackZoom(item.latitude, item.longitude))
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        const a = points[i]
        const b = points[j]
        if (a === undefined || b === undefined) throw new Error('no point')
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(48)
      }
    }
  })

  describe('a stack', () => {
    const only = (sites: readonly MapMarker[]): MapStack => {
      const { stacks } = groupSites(sites)
      const [stack, ...rest] = stacks
      if (stack === undefined || rest.length > 0) throw new Error('not exactly one stack')
      return stack
    }

    test('looks: by priority, highest first, at most three', () => {
      const stack = only([
        marker('a', LAT, LNG, 'empty'),
        marker('b', LAT, LNG, 'active'),
        marker('c', LAT, LNG, 'armed'),
        marker('d', LAT, LNG, 'lost'),
        marker('e', LAT, LNG, 'captured'),
      ])

      expect(stack.looks).toEqual(['active', 'captured', 'armed'])
    })

    test('looks: equal priority keeps the view order', () => {
      const stack = only([marker('a', LAT, LNG, 'armed'), marker('b', LAT, LNG, 'lost'), marker('c', LAT, LNG, 'armed')])

      expect(stack.looks).toEqual(['armed', 'armed', 'lost'])
    })

    test('an invalid site and an active one: invalid first, and the priority is invalid\'s', () => {
      const stack = only([marker('a', LAT, LNG, 'active'), marker('b', LAT, LNG, 'invalid')])

      expect(stack.looks).toEqual(['invalid', 'active'])
      expect(stack.priority).toBe(LOOK_PRIORITY.invalid)
    })

    test('count, label, key, priority, position', () => {
      const stack = only([
        marker('a', LAT, LNG, 'empty'),
        marker('b', northOf(4), LNG, 'captured'),
        marker('c', northOf(8), LNG, 'lost'),
      ])

      expect(stack.count).toBe(3)
      expect(stack.label).toBe('3 iscas no mesmo ponto')
      expect(stack.key).toBe('stack:a,b,c')
      expect(stack.priority).toBe(LOOK_PRIORITY.captured)
      expect(stack.latitude).toBeCloseTo(northOf(4), 12)
      expect(stack.longitude).toBeCloseTo(LNG, 12)
    })

    test('ids keep the view order, not the names\' or the ids\' order', () => {
      const stack = only([
        { ...marker('s-9', LAT, LNG), label: 'Isca 9, Armada' },
        { ...marker('s-10', LAT, LNG), label: 'Isca 10, Armada' },
      ])

      expect(stack.ids).toEqual(['s-9', 's-10'])
      expect(stack.key).toBe('stack:s-9,s-10')
    })
  })
})
