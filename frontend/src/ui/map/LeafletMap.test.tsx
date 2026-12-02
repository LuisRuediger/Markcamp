import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as L from 'leaflet'
import { createRef, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { GeoReading } from '../../core/ports'
import LeafletMap, { type LeafletMapHandle, type LeafletMapProps } from './LeafletMap'
import { LOOK_PRIORITY, MAP_ITEM_ATTRIBUTE, projectAtStackZoom, stackKey, type MapStack } from './mapGroups'
import type { MapMarker } from './mapMarkers'
import type { HeadingSource } from './useCompass'

// The real Leaflet 1.9.4 in jsdom. jsdom has no layout, so every element measures 0 × 0 and
// Leaflet would load no tile; the container's size is stubbed to 400 × 400 (jsdom does not
// fetch the images either). Rendered under StrictMode, like the app: the effect runs twice.

const KEY = 'test-key-123'

function marker(id: string, look: MapMarker['look'], latitude = -27.1, longitude = -49.1): MapMarker {
  return { id, latitude, longitude, look, label: `Isca ${id}, ${look}` }
}

const A = marker('1', 'armed', -27.1, -49.1)
const B = marker('2', 'active', -27.2, -49.2)

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function setup(
  markers: readonly MapMarker[] = [A, B],
  startView: LeafletMapProps['startView'] = null,
  position: GeoReading | null = null,
  heading: HeadingSource | null = null,
  stacks: readonly MapStack[] = [],
) {
  const onSelect = vi.fn<(id: string) => void>()
  const onSelectStack = vi.fn<(ids: readonly string[]) => void>()
  const onViewChange = vi.fn<LeafletMapProps['onViewChange']>()
  const ref = createRef<LeafletMapHandle>()
  let current: {
    markers: readonly MapMarker[]
    position: GeoReading | null
    heading: HeadingSource | null
    stacks: readonly MapStack[]
    openStack: string | null
    openSite: string | null
    itemsInteractive: boolean
  } = {
    markers,
    position,
    heading,
    stacks,
    openStack: null,
    openSite: null,
    itemsInteractive: true,
  }
  const element = () => (
    <StrictMode>
      <LeafletMap
        ref={ref}
        markers={current.markers}
        stacks={current.stacks}
        openStack={current.openStack}
        openSite={current.openSite}
        tileApiKey={KEY}
        startView={startView}
        onSelect={onSelect}
        onSelectStack={onSelectStack}
        itemsInteractive={current.itemsInteractive}
        onViewChange={onViewChange}
        position={current.position}
        heading={current.heading}
      />
    </StrictMode>
  )
  const rerender = (change: Partial<typeof current>) => {
    current = { ...current, ...change }
    result.rerender(element())
  }
  const result = render(element())
  function handle(): LeafletMapHandle {
    if (ref.current === null) throw new Error('no handle')
    return ref.current
  }
  return {
    ...result,
    onSelect,
    onSelectStack,
    onViewChange,
    handle,
    rerenderWith: (next: readonly MapMarker[]) => rerender({ markers: next }),
    rerenderStacks: (next: readonly MapStack[], openStack: string | null = null) => rerender({ stacks: next, openStack }),
    rerenderPosition: (next: GeoReading | null) => rerender({ position: next }),
    rerenderHeading: (next: HeadingSource | null) => rerender({ heading: next }),
    rerenderOpenSite: (next: string | null, openStack: string | null = null) => rerender({ openSite: next, openStack }),
    rerenderInteractive: (next: boolean) => rerender({ itemsInteractive: next }),
  }
}

function markerButton(label: string): HTMLElement {
  return screen.getByRole('button', { name: label })
}

function mapPanes(): Element[] {
  return [...document.querySelectorAll('.leaflet-map-pane')]
}

test('one focusable element per marker, role="button", named by its label', () => {
  setup()

  const buttons = screen.getAllByRole('button')
  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Isca 1, armed', 'Isca 2, active'])
  for (const button of buttons) {
    expect(button.tabIndex).toBe(0)
    expect(button.classList.contains('map-marker')).toBe(true)
  }
  expect(markerButton('Isca 2, active').classList.contains('map-marker--active')).toBe(true)
})

describe('selecting a marker', () => {
  test('click calls onSelect with its id', () => {
    const { onSelect } = setup()

    fireEvent.click(markerButton('Isca 2, active'))

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('2')
  })

  test.each(['Enter', ' '])('the %j key calls onSelect with its id', (key) => {
    const { onSelect } = setup()

    const notCancelled = fireEvent.keyDown(markerButton('Isca 1, armed'), { key })

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('1')
    // Space would scroll the page.
    if (key === ' ') expect(notCancelled).toBe(false)
  })

  test('another key does nothing', () => {
    const { onSelect } = setup()

    fireEvent.keyDown(markerButton('Isca 1, armed'), { key: 'a' })

    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('changing the markers', () => {
  test('adds, removes and restyles on the same map, without moving the view', () => {
    const { rerenderWith, onViewChange, onSelect } = setup()
    const [pane] = mapPanes()

    const changedB = { ...B, look: 'captured', label: 'Isca 2, captured' } satisfies MapMarker
    const C = marker('3', 'lost', -26.5, -48.5)
    rerenderWith([changedB, C])

    expect(screen.queryByRole('button', { name: 'Isca 1, armed' })).toBeNull()
    const restyled = markerButton('Isca 2, captured')
    expect(restyled.classList.contains('map-marker--captured')).toBe(true)
    expect(restyled.classList.contains('map-marker--active')).toBe(false)
    expect(markerButton('Isca 3, lost')).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(2)

    // The same map: its pane is still the one created at mount, and the only one.
    expect(mapPanes()).toEqual([pane])
    expect(pane?.isConnected).toBe(true)
    // Nothing recentred or refitted it.
    expect(onViewChange).not.toHaveBeenCalled()

    // The restyled marker still answers, once, to keyboard and click.
    fireEvent.keyDown(restyled, { key: 'Enter' })
    fireEvent.click(restyled)
    expect(onSelect.mock.calls).toEqual([['2'], ['2']])
  })

  test('a moved marker keeps its element and gets the new position', () => {
    const { rerenderWith } = setup()
    const before = markerButton('Isca 1, armed')
    // jsdom has no 3D transforms, so Leaflet places icons with left and top.
    const position = () => [before.style.left, before.style.top, before.style.transform].join()
    const old = position()

    rerenderWith([{ ...A, latitude: -27.0, longitude: -49.0 }, B])

    expect(markerButton('Isca 1, armed')).toBe(before)
    expect(position()).not.toBe(old)
  })
})

test('a move made on the map is reported with its centre and zoom', () => {
  const { onViewChange, container } = setup([A], null)
  const element = container.querySelector('.leaflet-map')
  if (element === null) throw new Error('no map')

  // Leaflet's own keyboard handler, active while the map has focus: "+" zooms in (no
  // animation in jsdom), which ends with moveend.
  fireEvent.focus(element)
  fireEvent.keyDown(document, { keyCode: 187, key: '+' })

  expect(onViewChange).toHaveBeenCalled()
  const view = onViewChange.mock.calls.at(-1)?.[0]
  expect(view?.zoom).toBe(17)
  expect(view?.latitude).toBeCloseTo(A.latitude, 6)
  expect(view?.longitude).toBeCloseTo(A.longitude, 6)
})

test('tiles come from Thunderforest Landscape, with the key', () => {
  setup()

  const tiles = [...document.querySelectorAll<HTMLImageElement>('img.leaflet-tile')]
  expect(tiles.length).toBeGreaterThan(0)
  for (const tile of tiles) {
    const url = new URL(tile.src)
    expect(url.origin).toBe('https://api.thunderforest.com')
    expect(url.pathname.startsWith('/landscape/')).toBe(true)
    expect(url.searchParams.get('apikey')).toBe(KEY)
  }
})

test('attribution: Thunderforest and OpenStreetMap, no "Leaflet"; no zoom buttons', () => {
  setup()

  const attribution = document.querySelector('.leaflet-control-attribution')
  expect(attribution?.textContent).toContain('© Thunderforest')
  expect(attribution?.textContent).toContain('© OpenStreetMap')
  expect(attribution?.textContent).not.toContain('Leaflet')
  expect(document.querySelector('.leaflet-control-zoom')).toBeNull()
})

describe('kept offline and the scale (slice F4-4a)', () => {
  test('every tile is a CORS request (crossorigin=""), so the service worker can keep it', () => {
    setup()

    const tiles = [...document.querySelectorAll<HTMLImageElement>('img.leaflet-tile')]
    expect(tiles.length).toBeGreaterThan(0)
    for (const tile of tiles) {
      expect(tile.getAttribute('crossorigin')).toBe('')
    }
  })

  test('one metric scale bar, still one after the StrictMode double effect', () => {
    setup()

    const scales = document.querySelectorAll('.leaflet-control-scale')
    expect(scales).toHaveLength(1)
    const lines = [...document.querySelectorAll('.leaflet-control-scale-line')]
    expect(lines).toHaveLength(1)
    const text = lines[0]?.textContent ?? ''
    expect(text).toMatch(/\d (m|km)$/)
    expect(text).not.toMatch(/ft|mi/)
    // In the bottom left corner.
    expect(scales[0]?.parentElement?.classList.contains('leaflet-bottom')).toBe(true)
    expect(scales[0]?.parentElement?.classList.contains('leaflet-left')).toBe(true)
    // The attribution is still the only other control.
    expect(document.querySelectorAll('.leaflet-control-attribution')).toHaveLength(1)
  })
})

test('unmount removes the map: the container is left empty', () => {
  const { container, unmount } = setup()
  const element = container.querySelector('.leaflet-map')
  if (element === null) throw new Error('no map')
  expect(element.childElementCount).toBeGreaterThan(0)

  unmount()

  expect(element.childElementCount).toBe(0)
  expect(document.querySelector('.leaflet-container')).toBeNull()
})

describe('the position (slice F4-3)', () => {
  const HERE: GeoReading = { latitude: -27.1, longitude: -49.1, accuracyM: 50 }

  const accuracyPaths = () => [...document.querySelectorAll('.leaflet-overlay-pane path')]
  const dots = () => [...document.querySelectorAll<HTMLElement>('.map-position')]

  function onlyDot(): HTMLElement {
    const [dot, ...rest] = dots()
    if (dot === undefined || rest.length > 0) throw new Error('not exactly one dot')
    return dot
  }

  function onlyPath(): Element {
    const [path, ...rest] = accuracyPaths()
    if (path === undefined || rest.length > 0) throw new Error('not exactly one path')
    return path
  }

  /** The circle's radius in pixels, from its SVG path: "M… a r,r 0 1,0 …". */
  function pathRadius(): number {
    const match = /a(\d+(?:\.\d+)?),/.exec(onlyPath().getAttribute('d') ?? '')
    if (match === null) throw new Error('not a circle path')
    return Number(match[1])
  }

  test('null: no circle and no dot', () => {
    setup([A, B], null, null)

    expect(accuracyPaths()).toHaveLength(0)
    expect(dots()).toHaveLength(0)
  })

  test('a position: one circle path and one dot, which takes no focus and no touch', () => {
    setup([A, B], null, HERE)

    expect(accuracyPaths()).toHaveLength(1)
    const dot = onlyDot()
    expect(dot.hasAttribute('tabindex')).toBe(false)
    expect(dot.hasAttribute('role')).toBe(false)
    expect(dot.classList.contains('leaflet-interactive')).toBe(false)
    expect(dot.getAttribute('aria-hidden')).toBe('true')
    // The circle takes no touch either.
    expect(onlyPath().classList.contains('leaflet-interactive')).toBe(false)
    // The site markers are still the only buttons.
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Isca 1, armed',
      'Isca 2, active',
    ])
  })

  test('the circle is in metres: its radius on screen doubles with one zoom in', () => {
    const { container } = setup([A], null, HERE)
    const before = pathRadius()
    const element = container.querySelector('.leaflet-map')
    if (element === null) throw new Error('no map')

    fireEvent.focus(element)
    fireEvent.keyDown(document, { keyCode: 187, key: '+' })

    expect(pathRadius()).toBeCloseTo(before * 2, -1)
  })

  test('a new position moves both on the same map; null removes both', () => {
    const { rerenderPosition } = setup([A, B], null, HERE)
    const [pane] = mapPanes()
    const dot = onlyDot()
    const path = onlyPath()
    const dotPlace = () => [dot.style.left, dot.style.top, dot.style.transform].join()
    const oldDot = dotPlace()
    const oldPath = path.getAttribute('d')

    rerenderPosition({ latitude: -27.15, longitude: -49.15, accuracyM: 50 })

    expect(onlyDot()).toBe(dot)
    expect(onlyPath()).toBe(path)
    expect(dotPlace()).not.toBe(oldDot)
    expect(path.getAttribute('d')).not.toBe(oldPath)
    expect(mapPanes()).toEqual([pane])

    // A new accuracy only: a bigger circle, same place.
    const movedPath = path.getAttribute('d')
    rerenderPosition({ latitude: -27.15, longitude: -49.15, accuracyM: 200 })
    expect(path.getAttribute('d')).not.toBe(movedPath)

    rerenderPosition(null)
    expect(dots()).toHaveLength(0)
    expect(accuracyPaths()).toHaveLength(0)
    expect(mapPanes()).toEqual([pane])
  })

  test('the position never moves the map', () => {
    const { rerenderPosition, onViewChange } = setup([A, B], null, HERE)

    rerenderPosition({ latitude: -20, longitude: -40, accuracyM: 10 })

    expect(onViewChange).not.toHaveBeenCalled()
  })
})

describe('the handle (slice F4-3)', () => {
  const FAR = { latitude: -20.5, longitude: -40.5 }

  test.each([
    [15, 17],
    [17, 17],
    [18, 18],
  ])('centerOn from zoom %i lands at %i on the point, reported by onViewChange', (from, to) => {
    const { handle, onViewChange } = setup([A, B], { latitude: -27.1, longitude: -49.1, zoom: from })
    expect(onViewChange).not.toHaveBeenCalled()

    handle().centerOn(FAR.latitude, FAR.longitude)

    const view = onViewChange.mock.calls.at(-1)?.[0]
    expect(view?.zoom).toBe(to)
    expect(view?.latitude).toBeCloseTo(FAR.latitude, 6)
    expect(view?.longitude).toBeCloseTo(FAR.longitude, 6)
  })

  test('touchedByUser: false at the start, true after a press on the map', () => {
    const { handle, container } = setup()
    const element = container.querySelector('.leaflet-map')
    if (element === null) throw new Error('no map')
    expect(handle().touchedByUser()).toBe(false)

    fireEvent.pointerDown(element)

    expect(handle().touchedByUser()).toBe(true)
  })

  test.each(['wheel', 'keydown'] as const)('touchedByUser: true after a %s on the map', (type) => {
    const { handle, container } = setup()
    const element = container.querySelector('.leaflet-map')
    if (element === null) throw new Error('no map')

    element.dispatchEvent(new Event(type, { bubbles: true }))

    expect(handle().touchedByUser()).toBe(true)
  })

  test('centerOn does not count as a touch', () => {
    const { handle } = setup()

    handle().centerOn(FAR.latitude, FAR.longitude)

    expect(handle().touchedByUser()).toBe(false)
  })
})

test('a Captured marker has the bee and no check mark (slice F4-3)', () => {
  setup([marker('1', 'captured')])

  const dot = markerButton('Isca 1, captured').querySelector('.map-marker__dot')
  expect(dot?.querySelectorAll('ellipse')).toHaveLength(3)
  expect(dot?.innerHTML).not.toContain('M5 12.5l4.5 4.5L19 7.5')
  expect(dot?.textContent).not.toContain('✓')
})

describe('the heading cone (slice F4-5)', () => {
  const HERE: GeoReading = { latitude: -27.1, longitude: -49.1, accuracyM: 50 }

  /** A HeadingSource the test delivers to, as useCompass's. */
  function fakeSource(first: number | null = 228) {
    const listeners = new Set<(trueDeg: number) => void>()
    let last = first
    const source: HeadingSource = {
      subscribe(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      current: () => last,
    }
    return {
      source,
      listenerCount: () => listeners.size,
      deliver(trueDeg: number) {
        last = trueDeg
        for (const listener of [...listeners]) listener(trueDeg)
      },
    }
  }

  const cones = () => [...document.querySelectorAll<HTMLElement>('.map-heading')]

  function onlyCone(): HTMLElement {
    const [cone, ...rest] = cones()
    if (cone === undefined || rest.length > 0) throw new Error('not exactly one cone')
    return cone
  }

  const coneRotation = () => onlyCone().querySelector('path')?.getAttribute('transform')

  test('no cone without a source, nor without a position', () => {
    const { rerenderHeading, rerenderPosition } = setup([A], null, HERE, null)
    expect(cones()).toHaveLength(0)

    rerenderPosition(null)
    rerenderHeading(fakeSource().source)
    expect(cones()).toHaveLength(0)
  })

  test('both: one cone, hidden from assistive technology, taking no touch and no focus, under the dot', () => {
    setup([A], null, HERE, fakeSource(228).source)

    const cone = onlyCone()
    expect(cone.getAttribute('aria-hidden')).toBe('true')
    expect(cone.classList.contains('leaflet-interactive')).toBe(false)
    expect(cone.hasAttribute('tabindex')).toBe(false)
    expect(cone.hasAttribute('role')).toBe(false)
    // Started right from current(): rotated by plus the true heading, the map has north up.
    expect(coneRotation()).toBe('rotate(228 60 60)')
    const dot = document.querySelector<HTMLElement>('.map-position')
    expect(Number(cone.style.zIndex)).toBeLessThan(Number(dot?.style.zIndex))
    expect(Number(cone.style.zIndex)).toBeGreaterThan(Number(markerButton('Isca 1, armed').style.zIndex))
    // The site marker is still the only button.
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  test('a delivery rotates it', () => {
    const heading = fakeSource(228)
    setup([A], null, HERE, heading.source)

    heading.deliver(91.5)

    expect(coneRotation()).toBe('rotate(91.5 60 60)')
  })

  test('the gradient id is unique per cone', () => {
    setup([A], null, HERE, fakeSource().source)
    const first = onlyCone().querySelector('radialGradient')?.id
    cleanup()
    setup([A], null, HERE, fakeSource().source)
    const second = onlyCone().querySelector('radialGradient')?.id

    expect(first).toBeTruthy()
    expect(second).not.toBe(first)
    expect(onlyCone().querySelector('path')?.getAttribute('fill')).toBe(`url(#${second})`)
  })

  test('it moves with the position, on the same element', () => {
    const { rerenderPosition } = setup([A], null, HERE, fakeSource().source)
    const cone = onlyCone()
    const place = () => [cone.style.left, cone.style.top, cone.style.transform].join()
    const old = place()

    rerenderPosition({ latitude: -27.15, longitude: -49.15, accuracyM: 50 })

    expect(onlyCone()).toBe(cone)
    expect(place()).not.toBe(old)
  })

  test('it goes when the source goes null, and when the position goes null', () => {
    const heading = fakeSource()
    const { rerenderHeading, rerenderPosition } = setup([A], null, HERE, heading.source)

    rerenderHeading(null)
    expect(cones()).toHaveLength(0)
    expect(heading.listenerCount()).toBe(0)

    rerenderHeading(heading.source)
    expect(cones()).toHaveLength(1)
    rerenderPosition(null)
    expect(cones()).toHaveLength(0)
    // The dot went too, as before.
    expect(document.querySelectorAll('.map-position')).toHaveLength(0)
  })

  test('a new source re-subscribes: the old one is left, the new one turns the cone', () => {
    const first = fakeSource(228)
    const { rerenderHeading } = setup([A], null, HERE, first.source)
    expect(first.listenerCount()).toBe(1)

    const second = fakeSource(10)
    rerenderHeading(second.source)

    expect(first.listenerCount()).toBe(0)
    expect(second.listenerCount()).toBe(1)
    expect(coneRotation()).toBe('rotate(10 60 60)')
    first.deliver(300)
    expect(coneRotation()).toBe('rotate(10 60 60)')
    second.deliver(20)
    expect(coneRotation()).toBe('rotate(20 60 60)')
  })

  test('the position arriving after the source: the cone starts at the last delivered heading', () => {
    const heading = fakeSource(228)
    const { rerenderPosition } = setup([A], null, null, heading.source)
    heading.deliver(45)
    expect(cones()).toHaveLength(0)

    rerenderPosition(HERE)

    expect(coneRotation()).toBe('rotate(45 60 60)')
  })
})

describe('center() (slice F4-5)', () => {
  test("the map's current centre; null after unmount", () => {
    const { handle, unmount } = setup([A, B], { latitude: -27.1, longitude: -49.1, zoom: 15 })
    const map = handle()

    expect(map.center()).toEqual({ latitude: expect.closeTo(-27.1, 6), longitude: expect.closeTo(-49.1, 6) })
    map.centerOn(-20.5, -40.5)
    expect(map.center()).toEqual({ latitude: expect.closeTo(-20.5, 6), longitude: expect.closeTo(-40.5, 6) })

    unmount()
    expect(map.center()).toBeNull()
  })
})

describe('stacks (slice F4-6)', () => {
  function stack(ids: readonly string[], looks: MapStack['looks'], latitude = -27.1, longitude = -49.1): MapStack {
    return {
      key: stackKey(ids),
      ids,
      latitude,
      longitude,
      looks,
      count: ids.length,
      label: `${ids.length} iscas no mesmo ponto`,
      priority: Math.max(...looks.map((look) => LOOK_PRIORITY[look])),
    }
  }

  const S = stack(['s-1', 's-2', 's-3'], ['active', 'captured', 'armed'])
  const stackButton = (count = 3) => screen.getByRole('button', { name: `${count} iscas no mesmo ponto` })

  test.each([
    ['Blumenau', -26.92, -49.07],
    ['the equator', 0, -49.07],
    ['60° S', -60, -70],
  ])("projectAtStackZoom matches Leaflet's EPSG3857 at zoom 18: %s", (_name, latitude, longitude) => {
    const ours = projectAtStackZoom(latitude, longitude)
    const leaflet = L.CRS.EPSG3857.latLngToPoint(L.latLng(latitude, longitude), 18)

    expect(Math.abs(ours.x - leaflet.x)).toBeLessThan(0.5)
    expect(Math.abs(ours.y - leaflet.y)).toBeLessThan(0.5)
  })

  test('one focusable button named by its label, not expanded; open: expanded and ringed, the same element', () => {
    const { rerenderStacks } = setup([], null, null, null, [S])

    const button = stackButton()
    expect(screen.getAllByRole('button')).toEqual([button])
    expect(button.tabIndex).toBe(0)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.classList.contains('map-stack--open')).toBe(false)
    // Three circles in the markers' look classes, the front one (highest priority) last, and the badge.
    const circles = [...button.querySelectorAll('.map-stack__item')]
    expect(circles.map((circle) => circle.classList.contains('map-marker--active'))).toEqual([false, false, true])
    expect(circles[0]?.classList.contains('map-marker--armed')).toBe(true)
    expect(button.querySelector('.map-stack__badge')?.textContent).toBe('×3')

    rerenderStacks([S], S.key)

    expect(stackButton()).toBe(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.classList.contains('map-stack--open')).toBe(true)

    rerenderStacks([S], null)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.classList.contains('map-stack--open')).toBe(false)
  })

  test('click, Enter and Space call onSelectStack with its ids, never onSelect', () => {
    const { onSelect, onSelectStack } = setup([A], null, null, null, [stack(['s-1', 's-2', 's-3'], ['armed'], -27.3, -49.3)])

    fireEvent.click(stackButton())
    const enter = fireEvent.keyDown(stackButton(), { key: 'Enter' })
    const space = fireEvent.keyDown(stackButton(), { key: ' ' })
    fireEvent.keyDown(stackButton(), { key: 'a' })

    expect(onSelectStack.mock.calls).toEqual([[['s-1', 's-2', 's-3']], [['s-1', 's-2', 's-3']], [['s-1', 's-2', 's-3']]])
    expect(onSelect).not.toHaveBeenCalled()
    expect(enter).toBe(true)
    // Space would scroll the page.
    expect(space).toBe(false)
  })

  describe('stacking order (X6)', () => {
    const zIndex = (element: HTMLElement) => Number(element.style.zIndex)
    /** About 11 m south of -27.1: about 21 px at zoom 18, so the 48 px markers overlap. */
    const SOUTH = -27.1001

    test('an empty marker to the south of an overlapping captured one: the captured one is on top', () => {
      setup([marker('1', 'captured'), marker('2', 'empty', SOUTH)], { latitude: -27.1, longitude: -49.1, zoom: 18 })

      const captured = markerButton('Isca 1, captured')
      const empty = markerButton('Isca 2, empty')
      // Leaflet's own order (its y, the z-index without the offset) alone would put the southern one on top.
      expect(zIndex(empty) - 100 * LOOK_PRIORITY.empty).toBeGreaterThan(zIndex(captured) - 100 * LOOK_PRIORITY.captured)
      expect(zIndex(captured)).toBeGreaterThan(zIndex(empty))
    })

    test('(x1) a site already on the map that changes status: its z-index follows, on the same element', () => {
      // About 30 m apart: about 56 px at zoom 18 (no stack, STACK_DISTANCE_PX is 48), 28 px at
      // zoom 17, where the 48 px markers overlap. The northern one is empty, under the armed one.
      const north = marker('1', 'empty', -27.1, -49.1)
      const south = marker('2', 'armed', -27.10027, -49.1)
      const { rerenderWith } = setup([north, south], { latitude: -27.1, longitude: -49.1, zoom: 17 })
      const northElement = markerButton('Isca 1, empty')
      const southElement = markerButton('Isca 2, armed')
      expect(zIndex(northElement)).toBeLessThan(zIndex(southElement))

      // A record deleted in the full history (slice F5-2a): only the look changes.
      rerenderWith([{ ...north, look: 'captured' }, south])

      expect(markerButton('Isca 1, empty')).toBe(northElement)
      expect(northElement.classList.contains('map-marker--captured')).toBe(true)
      expect(zIndex(northElement)).toBeGreaterThan(zIndex(southElement))
    })

    test("a stack's z-index follows its priority", () => {
      setup([], { latitude: -27.1, longitude: -49.1, zoom: 18 }, null, null, [
        stack(['a', 'b'], ['empty', 'empty'], -27.1, -49.1),
        stack(['c', 'd'], ['invalid', 'armed'], -27.1, -49.0999),
      ])

      const [low, high] = screen.getAllByRole('button')
      if (low === undefined || high === undefined) throw new Error('no stacks')
      expect(high.getAttribute('aria-expanded')).toBe('false')
      // Same latitude, so the same y: only the offsets differ.
      expect(zIndex(high) - zIndex(low)).toBe(100 * (LOOK_PRIORITY.invalid - LOOK_PRIORITY.empty))
    })

    test("the position dot is above any overlapping site, the cone too", () => {
      const heading: HeadingSource = { subscribe: () => () => {}, current: () => 10 }
      setup(
        [marker('1', 'invalid', SOUTH), marker('2', 'active', SOUTH)],
        { latitude: -27.1, longitude: -49.1, zoom: 18 },
        { latitude: -27.1, longitude: -49.1, accuracyM: 5 },
        heading,
        [stack(['a', 'b'], ['invalid'], SOUTH, -49.1001)],
      )

      const dot = document.querySelector<HTMLElement>('.map-position')
      const cone = document.querySelector<HTMLElement>('.map-heading')
      if (dot === null || cone === null) throw new Error('no dot or cone')
      for (const site of screen.getAllByRole('button')) {
        expect(zIndex(dot)).toBeGreaterThan(zIndex(site))
        expect(zIndex(cone)).toBeGreaterThan(zIndex(site))
      }
    })
  })

  test('stacks change with the props on the same map, without moving the view', () => {
    const { rerenderStacks, onViewChange, onSelectStack } = setup([A], null, null, null, [S])
    const [pane] = mapPanes()
    const before = stackButton()

    // The same stack with new looks: restyled in place.
    const restyled = { ...S, looks: ['invalid', 'active', 'captured'], priority: LOOK_PRIORITY.invalid } satisfies MapStack
    rerenderStacks([restyled])
    expect(stackButton()).toBe(before)
    expect(before.querySelectorAll('.map-marker--invalid')).toHaveLength(1)

    // A fourth member: a new key, so the old stack goes and a new one comes.
    const grown = stack(['s-1', 's-2', 's-3', 's-4'], ['active'])
    rerenderStacks([grown])
    expect(screen.queryByRole('button', { name: '3 iscas no mesmo ponto' })).toBeNull()
    const after = stackButton(4)
    expect(after).not.toBe(before)
    fireEvent.click(after)
    expect(onSelectStack).toHaveBeenCalledExactlyOnceWith(['s-1', 's-2', 's-3', 's-4'])

    rerenderStacks([])
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Isca 1, armed'])
    expect(mapPanes()).toEqual([pane])
    expect(onViewChange).not.toHaveBeenCalled()
  })

  test('the starting view fits a stack', () => {
    const { handle } = setup([], null, null, null, [stack(['a', 'b'], ['armed'], -27.3, -49.3)])

    expect(handle().center()).toEqual({ latitude: expect.closeTo(-27.3, 6), longitude: expect.closeTo(-49.3, 6) })
  })

  test('focusItem focuses a stack or a site by its key; an unknown key does nothing', () => {
    const { handle } = setup([A], null, null, null, [stack(['s-8', 's-9'], ['armed'], -27.3, -49.3)])

    handle().focusItem(stackKey(['s-8', 's-9']))
    expect(document.activeElement).toBe(stackButton(2))
    handle().focusItem('1')
    expect(document.activeElement).toBe(markerButton('Isca 1, armed'))
    handle().focusItem('nothing')
    expect(document.activeElement).toBe(markerButton('Isca 1, armed'))
  })
})

describe('the site panel on the map (slice F4-7)', () => {
  function stack(ids: readonly string[], latitude = -27.3, longitude = -49.3): MapStack {
    return {
      key: stackKey(ids),
      ids,
      latitude,
      longitude,
      looks: ['armed', 'armed'],
      count: ids.length,
      label: `${ids.length} iscas no mesmo ponto`,
      priority: LOOK_PRIORITY.armed,
    }
  }

  const S = stack(['s-8', 's-9'])
  const stackButton = () => screen.getByRole('button', { name: '2 iscas no mesmo ponto' })

  test('every site marker and every stack element carries the map item attribute', () => {
    setup([A, B], null, null, null, [S])

    const items = screen.getAllByRole('button')
    expect(items).toHaveLength(3)
    for (const item of items) {
      expect(item.hasAttribute(MAP_ITEM_ATTRIBUTE)).toBe(true)
    }
    // The attribute the map screen looks for, on the real elements.
    expect(document.querySelectorAll('[data-map-item]')).toHaveLength(3)
  })

  test('a lone open site: its marker expanded and ringed, on the same element; the others not expanded', () => {
    const { rerenderOpenSite } = setup([A, B], null, null, null, [S])
    const before = markerButton('Isca 1, armed')
    expect(before.getAttribute('aria-expanded')).toBe('false')
    expect(before.classList.contains('map-marker--open')).toBe(false)

    rerenderOpenSite('1')

    const open = markerButton('Isca 1, armed')
    expect(open).toBe(before)
    expect(open.getAttribute('aria-expanded')).toBe('true')
    expect(open.classList.contains('map-marker--open')).toBe(true)
    // Its look and the map item attribute survive the new icon.
    expect(open.classList.contains('map-marker--armed')).toBe(true)
    expect(open.hasAttribute(MAP_ITEM_ATTRIBUTE)).toBe(true)
    expect(markerButton('Isca 2, active').getAttribute('aria-expanded')).toBe('false')
    expect(markerButton('Isca 2, active').classList.contains('map-marker--open')).toBe(false)
    expect(stackButton().classList.contains('map-stack--open')).toBe(false)

    rerenderOpenSite(null)
    expect(open.getAttribute('aria-expanded')).toBe('false')
    expect(open.classList.contains('map-marker--open')).toBe(false)
  })

  test("a stacked open site: the stack is ringed, its aria-expanded stays its own panel's", () => {
    const { rerenderOpenSite } = setup([A, B], null, null, null, [S])
    const before = stackButton()

    rerenderOpenSite('s-9')

    expect(stackButton()).toBe(before)
    expect(before.classList.contains('map-stack--open')).toBe(true)
    expect(before.getAttribute('aria-expanded')).toBe('false')
    for (const label of ['Isca 1, armed', 'Isca 2, active']) {
      expect(markerButton(label).getAttribute('aria-expanded')).toBe('false')
    }

    // Its own panel open as well: expanded then.
    rerenderOpenSite('s-9', S.key)
    expect(before.getAttribute('aria-expanded')).toBe('true')
  })

  describe('reveal', () => {
    // A at the centre of the 400 × 400 map: y = 200.
    const AT_A = { latitude: A.latitude, longitude: A.longitude, zoom: 15 }

    /** The item's y in the container, from the map's centre, as Leaflet projects it. */
    function containerY(item: { latitude: number; longitude: number }, center: { latitude: number; longitude: number }, zoom: number) {
      const project = (latitude: number, longitude: number) => L.CRS.EPSG3857.latLngToPoint(L.latLng(latitude, longitude), zoom).y
      return 200 + project(item.latitude, item.longitude) - project(center.latitude, center.longitude)
    }

    test('an item under the panel: the map pans up, zoom unchanged, and the item ends inside the strip', async () => {
      const { handle, onViewChange } = setup([A], AT_A)
      const panBy = vi.spyOn(L.Map.prototype, 'panBy')

      // The strip is 0 to 150: y = 200 is under the panel.
      handle().reveal('1', { top: 0, bottom: 250 })

      expect(panBy).toHaveBeenCalledOnce()
      expect(panBy.mock.calls[0]?.[0]).toEqual([0, 125])
      // The default animation: moveend, and so onViewChange, when it ends.
      await vi.waitFor(() => expect(onViewChange).toHaveBeenCalled())
      const view = onViewChange.mock.calls.at(-1)?.[0]
      if (view === undefined) throw new Error('no view')
      expect(view.zoom).toBe(15)
      expect(view.latitude).not.toBeCloseTo(A.latitude, 6)
      // x unchanged, to within Leaflet's rounding of the pane to whole pixels (about 5 m here).
      expect(view.longitude).toBeCloseTo(A.longitude, 4)
      const y = containerY(A, view, 15)
      expect(y).toBeCloseTo(75, 0)
      expect(y).toBeGreaterThan(32)
      expect(y).toBeLessThan(150 - 32)
    })

    test('an item already inside the strip: no move', () => {
      const { handle, onViewChange } = setup([A], AT_A)
      const panBy = vi.spyOn(L.Map.prototype, 'panBy')

      // The strip is 0 to 300, its middle 150: y = 200 is off the middle but inside.
      handle().reveal('1', { top: 0, bottom: 100 })

      expect(panBy).not.toHaveBeenCalled()
      expect(onViewChange).not.toHaveBeenCalled()
      expect(handle().center()).toEqual({ latitude: expect.closeTo(A.latitude, 6), longitude: expect.closeTo(A.longitude, 6) })
    })

    test('an unknown key: no move', () => {
      const { handle, onViewChange } = setup([A], AT_A)
      const panBy = vi.spyOn(L.Map.prototype, 'panBy')

      handle().reveal('nothing', { top: 0, bottom: 250 })

      expect(panBy).not.toHaveBeenCalled()
      expect(onViewChange).not.toHaveBeenCalled()
    })
  })

  describe('bringIntoView (slice F5-2a)', () => {
    // B away from the centre, so the map must move to bring it in.
    const AT_A = { latitude: A.latitude, longitude: A.longitude, zoom: 15 }
    const INSETS = { top: 90, bottom: 250 }

    /** Where the item is in the container now, as the map projects it. */
    function containerPoint(map: LeafletMapHandle, item: { latitude: number; longitude: number }, zoom: number) {
      const center = map.center()
      if (center === null) throw new Error('no map')
      const project = (latitude: number, longitude: number) => L.CRS.EPSG3857.latLngToPoint(L.latLng(latitude, longitude), zoom)
      const delta = project(item.latitude, item.longitude).subtract(project(center.latitude, center.longitude))
      return { x: 200 + delta.x, y: 200 + delta.y }
    }

    test('zoom 15: 17; the marker halfway across, in the middle of the strip', async () => {
      const { handle, onViewChange } = setup([A, B], AT_A)

      handle().bringIntoView('2', INSETS, 17)

      await vi.waitFor(() => expect(onViewChange).toHaveBeenCalled())
      expect(onViewChange.mock.calls.at(-1)?.[0].zoom).toBe(17)
      const point = containerPoint(handle(), B, 17)
      expect(Math.abs(point.x - 200)).toBeLessThan(1)
      expect(Math.abs(point.y - (90 + (400 - 90 - 250) / 2))).toBeLessThan(1)
    })

    test('zoom 18: stays 18', async () => {
      const { handle, onViewChange } = setup([A, B], { ...AT_A, zoom: 18 })

      handle().bringIntoView('1', INSETS, 17)

      await vi.waitFor(() => expect(onViewChange).toHaveBeenCalled())
      expect(onViewChange.mock.calls.at(-1)?.[0].zoom).toBe(18)
      const point = containerPoint(handle(), A, 18)
      expect(Math.abs(point.y - 120)).toBeLessThan(1)
    })

    test("a stack's key works", async () => {
      const { handle, onViewChange } = setup([A], AT_A, null, null, [S])

      handle().bringIntoView(S.key, INSETS, 17)

      await vi.waitFor(() => expect(onViewChange).toHaveBeenCalled())
      const point = containerPoint(handle(), S, 17)
      expect(Math.abs(point.x - 200)).toBeLessThan(1)
      expect(Math.abs(point.y - 120)).toBeLessThan(1)
    })

    test('an unknown key changes nothing', () => {
      const { handle, onViewChange } = setup([A, B], AT_A)

      handle().bringIntoView('nothing', INSETS, 17)

      expect(onViewChange).not.toHaveBeenCalled()
      expect(handle().center()).toEqual({ latitude: expect.closeTo(A.latitude, 6), longitude: expect.closeTo(A.longitude, 6) })
    })
  })
})

describe('the New site crosshair (slice F5-1)', () => {
  describe('pointAt and placeAt', () => {
    const HERE = { latitude: -27.1234567, longitude: -49.7654321 }

    test.each([
      ['the middle', 200, 200],
      ['above the middle, as under the crosshair', 200, 130],
      ['off to one side', 90, 310],
    ])('placeAt(…, 18, x, y) then pointAt(x, y) gives the point back at zoom 18: %s', async (_name, x, y) => {
      const { handle, onViewChange } = setup([A, B], { latitude: -27.1, longitude: -49.1, zoom: 15 })

      handle().placeAt(HERE.latitude, HERE.longitude, 18, x, y)

      // Reported like any move, after any animation.
      await vi.waitFor(() => expect(onViewChange).toHaveBeenCalled())
      expect(onViewChange.mock.calls.at(-1)?.[0].zoom).toBe(18)
      const point = handle().pointAt(x, y)
      expect(Math.abs((point?.latitude ?? 0) - HERE.latitude)).toBeLessThan(1e-6)
      expect(Math.abs((point?.longitude ?? 0) - HERE.longitude)).toBeLessThan(1e-6)
    })

    test('zoom 19 asked: zoom 18, the map maximum, with the point still at (x, y)', async () => {
      const { handle, onViewChange } = setup([A, B], { latitude: -27.1, longitude: -49.1, zoom: 15 })

      handle().placeAt(HERE.latitude, HERE.longitude, 19, 200, 130)

      await vi.waitFor(() => expect(onViewChange).toHaveBeenCalled())
      expect(onViewChange.mock.calls.at(-1)?.[0].zoom).toBe(18)
      const point = handle().pointAt(200, 130)
      expect(Math.abs((point?.latitude ?? 0) - HERE.latitude)).toBeLessThan(1e-6)
      expect(Math.abs((point?.longitude ?? 0) - HERE.longitude)).toBeLessThan(1e-6)
    })

    test('pointAt(200, 200) is the centre; null after unmount; placeAt then does nothing', () => {
      const { handle, unmount } = setup([A, B], { latitude: -27.1, longitude: -49.1, zoom: 15 })
      const map = handle()

      // To within Leaflet's rounding of the pixel origin to whole pixels (about 4 m at zoom 15).
      expect(map.pointAt(200, 200)).toEqual({ latitude: expect.closeTo(-27.1, 4), longitude: expect.closeTo(-49.1, 4) })

      unmount()
      expect(map.pointAt(200, 200)).toBeNull()
      expect(() => map.placeAt(HERE.latitude, HERE.longitude, 18, 200, 130)).not.toThrow()
    })
  })

  describe('itemsInteractive', () => {
    function stack(ids: readonly string[]): MapStack {
      return {
        key: stackKey(ids),
        ids,
        latitude: -27.3,
        longitude: -49.3,
        looks: ['armed', 'armed'],
        count: ids.length,
        label: `${ids.length} iscas no mesmo ponto`,
        priority: LOOK_PRIORITY.armed,
      }
    }

    const S = stack(['s-8', 's-9'])
    const items = () => [...document.querySelectorAll<HTMLElement>(`[${MAP_ITEM_ATTRIBUTE}]`)]

    test('false: clicks, Enter and Space do nothing; out of the tab order; presses go through; the same elements', () => {
      const { onSelect, onSelectStack, rerenderInteractive } = setup([A, B], null, null, null, [S])
      const before = items()
      expect(before).toHaveLength(3)

      rerenderInteractive(false)

      expect(items()).toEqual(before)
      for (const item of before) {
        expect(item.tabIndex).toBe(-1)
        expect(item.getAttribute('tabindex')).toBe('-1')
        expect(item.style.pointerEvents).toBe('none')
        fireEvent.click(item)
        fireEvent.keyDown(item, { key: 'Enter' })
        const notCancelled = fireEvent.keyDown(item, { key: ' ' })
        // Space is not taken either.
        expect(notCancelled).toBe(true)
      }
      expect(onSelect).not.toHaveBeenCalled()
      expect(onSelectStack).not.toHaveBeenCalled()
    })

    test('back to true: tappable again, in the tab order, on the same elements', () => {
      const { onSelect, onSelectStack, rerenderInteractive } = setup([A, B], null, null, null, [S])
      const before = items()
      rerenderInteractive(false)

      rerenderInteractive(true)

      expect(items()).toEqual(before)
      for (const item of before) {
        expect(item.tabIndex).toBe(0)
        expect(item.style.pointerEvents).toBe('')
      }
      fireEvent.click(markerButton('Isca 2, active'))
      fireEvent.keyDown(screen.getByRole('button', { name: '2 iscas no mesmo ponto' }), { key: 'Enter' })
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('2')
      expect(onSelectStack).toHaveBeenCalledExactlyOnceWith(['s-8', 's-9'])
    })

    test('false: a marker that comes or changes meanwhile is not interactive either', () => {
      const { onSelect, rerenderInteractive, rerenderWith, rerenderOpenSite } = setup([A], null, null, null, [])
      rerenderInteractive(false)

      rerenderWith([A, B])
      // A new icon (the open ring) on an existing marker.
      rerenderOpenSite('1')

      for (const item of items()) {
        expect(item.tabIndex).toBe(-1)
        expect(item.style.pointerEvents).toBe('none')
        fireEvent.click(item)
      }
      expect(onSelect).not.toHaveBeenCalled()
    })
  })
})
