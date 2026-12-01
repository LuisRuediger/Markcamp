import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useImperativeHandle, useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { RecordableType } from '../core/baitSiteRules'
import type { BaitSiteEventType } from '../core/baitSiteStateMachine'
import { createFakeLocalStore } from '../core/fakeLocalStore'
import { trueHeading } from '../core/heading'
import { toHistoryInstant, type HistoryInstant } from '../core/historyOrder'
import { createProjectViewCache } from '../core/localMerge'
import type { LocalBaitSite, LocalEvent, LocalStore } from '../core/localStore'
import type { GeoReading, HeadingPermission } from '../core/ports'
import { createFakeGeolocation } from './fakeGeolocation'
import { createFakeHeading } from './fakeHeading'
import { ptBR } from './i18n/pt-BR'
import { declinationDeg } from './map/declination'
import type { LeafletMapHandle, LeafletMapProps } from './map/LeafletMap'
import { MAP_ITEM_ATTRIBUTE } from './map/mapGroups'
import type { MapView } from './map/mapMarkers'
import MapScreen from './MapScreen'

// jsdom cannot draw a map, and LeafletMap.test.tsx covers the real one: here it is a double
// that shows one button per marker and one per stack (slices F4-6 and F4-7, each carrying the
// map item attribute like the real ones), records the props it gets (openSite included) and
// hands a fake handle to the ref (slice F4-3), with reveal and focusItem spies. The only module
// mock of slice F4-1. Its centre is Blumenau (slice F4-5).
const leafletMap = vi.hoisted(() => vi.fn<(props: LeafletMapProps) => void>())
const handle = vi.hoisted(() => ({
  centerOn: vi.fn<LeafletMapHandle['centerOn']>(),
  touchedByUser: vi.fn<LeafletMapHandle['touchedByUser']>(() => false),
  center: vi.fn<LeafletMapHandle['center']>(() => ({ latitude: -26.92, longitude: -49.07 })),
  focusItem: vi.fn<LeafletMapHandle['focusItem']>(),
  reveal: vi.fn<LeafletMapHandle['reveal']>(),
}))

vi.mock('./map/LeafletMap', () => ({
  default: function FakeLeafletMap(props: LeafletMapProps) {
    leafletMap(props)
    useImperativeHandle(props.ref, () => handle, [])
    return (
      <div data-testid="map">
        {props.markers.map((marker) => (
          <button key={marker.id} type="button" {...{ [MAP_ITEM_ATTRIBUTE]: '' }} onClick={() => props.onSelect(marker.id)}>
            {marker.label}
          </button>
        ))}
        {props.stacks.map((stack) => (
          <button key={stack.key} type="button" {...{ [MAP_ITEM_ATTRIBUTE]: '' }} onClick={() => props.onSelectStack(stack.ids)}>
            {stack.label}
          </button>
        ))}
      </div>
    )
  },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const P = 'p-1'

/** At -27.1, -49.1 unless told otherwise: sites at the same place are one stack (slice F4-6). */
function site(id: string, name: string, longitude = -49.1): LocalBaitSite {
  return { id, projectId: P, name, latitude: -27.1, longitude, locationAccuracyM: 5, createdAt: '2026-11-01T12:00:00Z' }
}

/** About 1 km west of -49.1 at this latitude: a separate marker. */
const FAR_LONGITUDE = -49.11

function installed(baitSiteId: string): LocalEvent {
  const occurredAt = toHistoryInstant('2026-11-03T10:00:00Z')
  if (occurredAt === null) throw new Error('not an instant')
  return {
    id: `${baitSiteId}-installed`,
    projectId: P,
    baitSiteId,
    type: 'INSTALLED',
    occurredAt,
    speciesId: null,
    identifiedEventId: null,
    recordedAt: '2026-11-03T12:00:00Z',
  }
}

async function project(store: LocalStore, sites: LocalBaitSite[]) {
  await store.replaceProjects([{ id: P, name: 'Apiário da Serra', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' }])
  await store.replaceProjectSnapshot(P, { baitSites: sites, events: sites.map((s) => installed(s.id)), species: [] })
}

async function setup(
  prepare: (store: LocalStore) => Promise<void> = async () => {},
  savedView: MapView | null = null,
  openSiteAtStart: string | null = null,
) {
  leafletMap.mockClear()
  handle.centerOn.mockClear()
  handle.focusItem.mockClear()
  handle.reveal.mockClear()
  handle.touchedByUser.mockReset()
  handle.touchedByUser.mockReturnValue(false)
  const store = createFakeLocalStore()
  await prepare(store)
  const onOpenSiteChange = vi.fn<(baitSiteId: string | null) => void>()
  const onRecord = vi.fn<(baitSiteId: string, type: RecordableType) => void>()
  const onOpenHistory = vi.fn<(baitSiteId: string) => void>()
  const onViewChange = vi.fn<(view: MapView) => void>()
  const geo = createFakeGeolocation()
  const heading = createFakeHeading()
  const view = createProjectViewCache(store)(P)
  // The compass's on/off and the open site belong to App: here states, as App's.
  function Harness() {
    const [compassOn, setCompassOn] = useState(false)
    const [openSiteId, setOpenSiteId] = useState(openSiteAtStart)
    return (
      <MapScreen
        view={view}
        tileApiKey="key"
        savedView={savedView}
        onViewChange={onViewChange}
        openSiteId={openSiteId}
        onOpenSiteChange={(baitSiteId) => {
          onOpenSiteChange(baitSiteId)
          setOpenSiteId(baitSiteId)
        }}
        onRecord={onRecord}
        onOpenHistory={onOpenHistory}
        geolocation={geo.port}
        heading={heading.port}
        compassOn={compassOn}
        onCompassChange={setCompassOn}
      />
    )
  }
  const result = render(<Harness />)
  return { store, onOpenSiteChange, onRecord, onOpenHistory, onViewChange, geo, heading, unmount: result.unmount }
}

test('loading first, then the header: MarkCamp, the project name and its number of sites', async () => {
  await setup((store) => project(store, [site('s-1', 'Isca 1'), site('s-2', 'Isca 2')]))

  expect(screen.getByText(ptBR.sites.loading)).toBeTruthy()
  expect(await screen.findByText('Apiário da Serra · 2 iscas')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'MarkCamp' })).toBeTruthy()
  expect(screen.queryByText(ptBR.map.empty)).toBeNull()
})

test('one site: "1 isca"', async () => {
  await setup((store) => project(store, [site('s-1', 'Isca 1')]))

  expect(await screen.findByText('Apiário da Serra · 1 isca')).toBeTruthy()
})

test('an empty project: the map with the empty text over it', async () => {
  await setup((store) => project(store, []))

  expect(await screen.findByText(ptBR.map.empty)).toBeTruthy()
  expect(screen.getByText('Apiário da Serra · 0 iscas')).toBeTruthy()
  expect(leafletMap).toHaveBeenCalled()
  expect(leafletMap.mock.calls.at(-1)?.[0].markers).toEqual([])
})

test("the map gets the markers, the key and the saved view; selecting a marker opens its site's panel", async () => {
  const saved: MapView = { latitude: -27.15, longitude: -49.15, zoom: 15 }
  const { onOpenSiteChange, onViewChange } = await setup((store) => project(store, [site('s-1', 'Isca 1'), site('s-2', 'Isca 2', FAR_LONGITUDE)]), saved)

  fireEvent.click(await screen.findByRole('button', { name: 'Isca 2, Armada' }))
  // Slice F4-7: the panel over the map, no longer the Site screen.
  expect(onOpenSiteChange).toHaveBeenCalledExactlyOnceWith('s-2')
  expect(screen.getByRole('region', { name: 'Isca 2' })).toBeTruthy()

  const props = leafletMap.mock.calls.at(-1)?.[0]
  expect(props?.markers.map((marker) => marker.id)).toEqual(['s-1', 's-2'])
  expect(props?.tileApiKey).toBe('key')
  expect(props?.startView).toBe(saved)
  // The screen hands the map's report straight up.
  props?.onViewChange(saved)
  expect(onViewChange).toHaveBeenCalledExactlyOnceWith(saved)
})

test('no saved view: the map gets null and fits the sites itself', async () => {
  await setup((store) => project(store, [site('s-1', 'Isca 1')]))
  await screen.findByText('Apiário da Serra · 1 isca')

  expect(leafletMap.mock.calls.at(-1)?.[0].startView).toBeNull()
})

test('a project that is gone: "Projeto não encontrado" and no map', async () => {
  await setup()

  expect(await screen.findByRole('heading', { name: ptBR.sites.projectNotFound })).toBeTruthy()
  expect(leafletMap).not.toHaveBeenCalled()
})

describe('the position (slice F4-3)', () => {
  const HERE: GeoReading = { latitude: -27.3, longitude: -49.3, accuracyM: 8 }
  const THERE: GeoReading = { latitude: -27.4, longitude: -49.4, accuracyM: 4 }

  /** The map's project with one site, shown. */
  async function shown(savedView: MapView | null = null) {
    const rendered = await setup((store) => project(store, [site('s-1', 'Isca 1')]), savedView)
    await screen.findByText('Apiário da Serra · 1 isca')
    return rendered
  }

  const lastProps = () => leafletMap.mock.calls.at(-1)?.[0]
  const centerButton = () => screen.queryByRole<HTMLButtonElement>('button', { name: /^Centralizar na sua posição/ })
  const blockedWarning = () => screen.queryByText(ptBR.map.locationBlocked)

  test('the map gets the reading as its position, null before', async () => {
    const { geo } = await shown()
    expect(lastProps()?.position).toBeNull()

    act(() => geo.emit(HERE))

    expect(lastProps()?.position).toEqual(HERE)
  })

  test('the map screen watches once, and stops on unmount', async () => {
    const { geo, unmount } = await shown()
    expect(geo.watch).toHaveBeenCalledOnce()
    expect(geo.activeCount()).toBe(1)

    unmount()

    expect(geo.activeCount()).toBe(0)
  })

  describe('the jump to the position', () => {
    test('no saved view: the first reading centres the map on it, once', async () => {
      const { geo } = await shown()
      expect(handle.centerOn).not.toHaveBeenCalled()

      act(() => geo.emit(HERE))
      expect(handle.centerOn).toHaveBeenCalledExactlyOnceWith(HERE.latitude, HERE.longitude)

      act(() => geo.emit(THERE))
      expect(handle.centerOn).toHaveBeenCalledOnce()
    })

    test('a saved view: never', async () => {
      const { geo } = await shown({ latitude: -27.15, longitude: -49.15, zoom: 15 })

      act(() => geo.emit(HERE))
      act(() => geo.emit(THERE))

      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('the map touched before the reading: never, not even on a later reading', async () => {
      const { geo } = await shown()
      handle.touchedByUser.mockReturnValue(true)

      act(() => geo.emit(HERE))
      handle.touchedByUser.mockReturnValue(false)
      act(() => geo.emit(THERE))

      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('denied: never', async () => {
      const { geo } = await shown()

      act(() => geo.fail('denied'))

      expect(handle.centerOn).not.toHaveBeenCalled()
    })
  })

  describe('the centre button', () => {
    test('searching: disabled, with the searching name', async () => {
      await shown()

      const button = screen.getByRole<HTMLButtonElement>('button', { name: ptBR.map.centerSearching })
      expect(button.disabled).toBe(true)
    })

    test('located: enabled; a tap centres on the last reading', async () => {
      const { geo } = await shown()
      act(() => geo.emit(HERE))
      act(() => geo.emit(THERE))
      handle.centerOn.mockClear()

      const button = screen.getByRole<HTMLButtonElement>('button', { name: ptBR.map.center })
      expect(button.disabled).toBe(false)
      fireEvent.click(button)

      expect(handle.centerOn).toHaveBeenCalledExactlyOnceWith(THERE.latitude, THERE.longitude)
    })

    test('unsupported: no button', async () => {
      const { geo } = await shown()

      act(() => geo.fail('unsupported'))

      expect(centerButton()).toBeNull()
    })
  })

  describe('the blocked warning', () => {
    async function denied() {
      const rendered = await shown()
      act(() => rendered.geo.fail('denied'))
      return rendered
    }

    const tapCenter = () => fireEvent.click(screen.getByRole('button', { name: ptBR.map.center }))

    test('denied: the button is enabled, and the warning shows only after a tap', async () => {
      await denied()
      expect(blockedWarning()).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()

      const button = screen.getByRole<HTMLButtonElement>('button', { name: ptBR.map.center })
      expect(button.disabled).toBe(false)
      fireEvent.click(button)

      expect(screen.getByRole('status').textContent).toBe(ptBR.map.locationBlocked)
      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('hides after 6 s; each tap shows it again from 0', async () => {
      await denied()
      vi.useFakeTimers()

      tapCenter()
      act(() => vi.advanceTimersByTime(5000))
      expect(blockedWarning()).not.toBeNull()

      // A second tap restarts the 6 s.
      tapCenter()
      act(() => vi.advanceTimersByTime(5000))
      expect(blockedWarning()).not.toBeNull()
      act(() => vi.advanceTimersByTime(1000))
      expect(blockedWarning()).toBeNull()

      tapCenter()
      expect(blockedWarning()).not.toBeNull()
    })

    test('hides on a press on the map; a press on the button does not hide it', async () => {
      await denied()
      tapCenter()

      fireEvent.pointerDown(screen.getByRole('button', { name: ptBR.map.center }))
      expect(blockedWarning()).not.toBeNull()

      fireEvent.pointerDown(screen.getByTestId('map'))
      expect(blockedWarning()).toBeNull()

      tapCenter()
      expect(blockedWarning()).not.toBeNull()
    })

    test('never by itself: not on denied, not after a while', async () => {
      await denied()
      vi.useFakeTimers()

      act(() => vi.advanceTimersByTime(10_000))

      expect(blockedWarning()).toBeNull()
    })
  })
})

describe('the compass (slice F4-5)', () => {
  /** The map's project with one site, shown, then fake timers (they fake animation frames too). */
  async function shown() {
    const rendered = await setup((store) => project(store, [site('s-1', 'Isca 1')]))
    await screen.findByText('Apiário da Serra · 1 isca')
    vi.useFakeTimers()
    return rendered
  }

  const compassButton = () => screen.getByRole('button', { name: ptBR.map.compass })
  const lastProps = () => leafletMap.mock.calls.at(-1)?.[0]
  const notice = () => screen.queryByRole('status')
  const rose = () => {
    const group = compassButton().querySelector('svg > g')
    if (group === null) throw new Error('no rose')
    return group
  }

  async function tapAndAnswer(rendered: Awaited<ReturnType<typeof shown>>, permission: HeadingPermission) {
    fireEvent.click(compassButton())
    await act(async () => {
      rendered.heading.answer(permission)
    })
  }

  /** On, and one heading delivered. */
  async function delivering(magneticDeg = 244) {
    const rendered = await shown()
    await tapAndAnswer(rendered, 'granted')
    act(() => {
      rendered.heading.emit(magneticDeg)
      vi.advanceTimersToNextFrame()
    })
    return rendered
  }

  /** A matchMedia whose "(orientation: landscape)" the test turns. */
  function stubOrientation() {
    let landscape = false
    const listeners = new Set<() => void>()
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return landscape
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }))
    return (next: 'landscape' | 'portrait') => {
      landscape = next === 'landscape'
      act(() => {
        for (const listener of [...listeners]) listener()
      })
    }
  }

  test('a button named "Bússola", not pressed; the rose N up', async () => {
    await shown()

    expect(compassButton().getAttribute('aria-pressed')).toBe('false')
    expect(rose().getAttribute('transform')).toBeNull()
  })

  test('a tap calls enable(); granted: pressed, listening', async () => {
    const rendered = await shown()

    fireEvent.click(compassButton())
    expect(rendered.heading.enable).toHaveBeenCalledOnce()
    await act(async () => {
      rendered.heading.answer('granted')
    })

    expect(compassButton().getAttribute('aria-pressed')).toBe('true')
    expect(rendered.heading.activeCount()).toBe(1)
  })

  test.each([
    ['denied', ptBR.map.compassDenied],
    ['unsupported', ptBR.map.compassMissing],
  ] as const)('%s: the notice, and the button stays off', async (permission, text) => {
    const rendered = await shown()

    await tapAndAnswer(rendered, permission)

    expect(notice()?.textContent).toBe(text)
    expect(compassButton().getAttribute('aria-pressed')).toBe('false')
  })

  test('no heading for 3 s: "Este aparelho não tem bússola." and off again', async () => {
    const rendered = await shown()
    await tapAndAnswer(rendered, 'granted')

    act(() => vi.advanceTimersByTime(3000))

    expect(notice()?.textContent).toBe(ptBR.map.compassMissing)
    expect(compassButton().getAttribute('aria-pressed')).toBe('false')
    expect(rendered.heading.activeCount()).toBe(0)
  })

  test('a compass notice hides after 6 s', async () => {
    const rendered = await shown()
    await tapAndAnswer(rendered, 'denied')

    act(() => vi.advanceTimersByTime(5999))
    expect(notice()).not.toBeNull()
    act(() => vi.advanceTimersByTime(1))

    expect(notice()).toBeNull()
  })

  test('a compass notice hides on a press on the map, not on a press on the compass button', async () => {
    const rendered = await shown()
    await tapAndAnswer(rendered, 'denied')

    fireEvent.pointerDown(compassButton())
    expect(notice()?.textContent).toBe(ptBR.map.compassDenied)
    // On the rose inside the button too.
    fireEvent.pointerDown(rose())
    expect(notice()).not.toBeNull()

    fireEvent.pointerDown(screen.getByTestId('map'))
    expect(notice()).toBeNull()
  })

  test('a new notice replaces the shown one, from 0', async () => {
    const rendered = await shown()
    await tapAndAnswer(rendered, 'denied')
    act(() => vi.advanceTimersByTime(5000))

    await tapAndAnswer(rendered, 'unsupported')
    act(() => vi.advanceTimersByTime(5000))

    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(notice()?.textContent).toBe(ptBR.map.compassMissing)
  })

  test('landscape while on: "Gire o celular…", the rose faded; back to portrait the notice goes at once', async () => {
    const turn = stubOrientation()
    const rendered = await delivering()

    turn('landscape')

    expect(notice()?.textContent).toBe(ptBR.map.compassLandscape)
    expect(compassButton().classList.contains('map-compass--landscape')).toBe(true)
    expect(compassButton().getAttribute('aria-pressed')).toBe('true')
    expect(lastProps()?.heading).toBeNull()
    expect(rendered.heading.activeCount()).toBe(0)

    turn('portrait')

    expect(notice()).toBeNull()
    expect(compassButton().classList.contains('map-compass--landscape')).toBe(false)
    expect(rendered.heading.activeCount()).toBe(1)
  })

  test('the map gets heading null when off, a source when on and delivering', async () => {
    const rendered = await shown()
    expect(lastProps()?.heading).toBeNull()

    await tapAndAnswer(rendered, 'granted')
    expect(lastProps()?.heading).toBeNull()

    act(() => {
      rendered.heading.emit(244)
      vi.advanceTimersToNextFrame()
    })
    const source = lastProps()?.heading
    expect(source?.current()).toBeCloseTo(trueHeading(244, declinationDeg(-26.92, -49.07, new Date())), 9)

    fireEvent.click(compassButton())
    expect(lastProps()?.heading).toBeNull()
  })

  test('244 magnetic at Blumenau: the rose stays north-up while the cone gets the heading', async () => {
    const rendered = await delivering(244)

    expect(rose().getAttribute('transform')).toBeNull()
    expect(lastProps()?.heading?.current()).toBeCloseTo(trueHeading(244, declinationDeg(-26.92, -49.07, new Date())), 2)

    act(() => {
      rendered.heading.emit(100)
      vi.advanceTimersToNextFrame()
    })
    expect(rose().getAttribute('transform')).toBeNull()

    fireEvent.click(compassButton())
    expect(rose().getAttribute('transform')).toBeNull()
  })
})

describe('stacks (slice F4-6)', () => {
  /** Another place, about 1 km south-west: a second stack, apart from the first. */
  function elsewhere(id: string, name: string): LocalBaitSite {
    return { ...site(id, name, FAR_LONGITUDE), latitude: -27.11 }
  }

  /** s-1 and s-2 at one place, s-3 about 1 km away. */
  async function shown(sites: LocalBaitSite[] = [site('s-1', 'Isca 1'), site('s-2', 'Isca 2'), site('s-3', 'Isca 3', FAR_LONGITUDE)]) {
    const rendered = await setup((store) => project(store, sites))
    await screen.findByText(`Apiário da Serra · ${sites.length} iscas`)
    return rendered
  }

  const lastProps = () => leafletMap.mock.calls.at(-1)?.[0]
  const stackButton = (count = 2) => screen.getAllByRole('button', { name: `${count} iscas no mesmo ponto` })[0]
  const panel = () => screen.queryByRole('region', { name: /iscas no mesmo ponto$/ })

  function openPanel(): HTMLElement {
    const found = panel()
    if (found === null) throw new Error('no panel')
    return found
  }

  /** A finger's tap: the press (which the screen captures), then the click. */
  function tap(element: Element | undefined) {
    if (element === undefined) throw new Error('nothing to tap')
    fireEvent.pointerDown(element)
    fireEvent.click(element)
  }

  test('two sites at the same place and one 1 km away: one stack and one marker; the header counts all three', async () => {
    await shown()

    expect(screen.getAllByRole('button', { name: '2 iscas no mesmo ponto' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Isca 3, Armada' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Isca 1, Armada' })).toBeNull()
    expect(screen.getByText('Apiário da Serra · 3 iscas')).toBeTruthy()
    expect(lastProps()?.markers.map((marker) => marker.id)).toEqual(['s-3'])
    expect(lastProps()?.stacks.map((stack) => stack.ids)).toEqual([['s-1', 's-2']])
    expect(lastProps()?.openStack).toBeNull()
  })

  test("tapping the stack: the panel with one row per site in the view's order; a row opens its site's panel", async () => {
    const { onOpenSiteChange } = await shown()

    tap(stackButton())

    const heading = screen.getByRole('heading', { name: '2 iscas no mesmo ponto' })
    // The focus goes to the title, so a screen reader reads it.
    expect(document.activeElement).toBe(heading)
    const rows = within(openPanel())
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-label') !== ptBR.map.stackClose)
    // The same summary as the Project list: status, date of the last event.
    expect(rows.map((row) => row.textContent)).toEqual(['Isca 1 Armada · desde 03/11', 'Isca 2 Armada · desde 03/11'])
    expect(within(openPanel()).getByRole('button', { name: 'Isca 2 Armada · desde 03/11' })).toBe(rows[1])
    expect(lastProps()?.openStack).toBe('stack:s-1,s-2')

    tap(rows[1])

    // Slice F4-7: that site's panel replaces the stack's.
    expect(onOpenSiteChange).toHaveBeenCalledExactlyOnceWith('s-2')
    expect(panel()).toBeNull()
    expect(lastProps()?.openStack).toBeNull()
    expect(screen.getByRole('region', { name: 'Isca 2' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Isca 2' }))
    expect(lastProps()?.openSite).toBe('s-2')
  })

  test("rows in the view's order, not by name", async () => {
    // The view is in id order; by name "Isca 10" would come before "Isca 9".
    await shown([site('s-1', 'Isca 9'), site('s-2', 'Isca 10')])

    tap(stackButton())

    const names = [...openPanel().querySelectorAll('.stack-panel__name')].map((name) => name.textContent)
    expect(names).toEqual(['Isca 9', 'Isca 10'])
  })

  describe('closing', () => {
    test('the X: closed, and the focus back to the stack', async () => {
      await shown()
      tap(stackButton())

      tap(screen.getByRole('button', { name: ptBR.map.stackClose }))

      expect(panel()).toBeNull()
      expect(lastProps()?.openStack).toBeNull()
      expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith('stack:s-1,s-2')
    })

    test('Escape inside the panel: closed, and the focus back to the stack', async () => {
      await shown()
      tap(stackButton())

      fireEvent.keyDown(screen.getByRole('button', { name: 'Isca 1 Armada · desde 03/11' }), { key: 'Escape' })

      expect(panel()).toBeNull()
      expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith('stack:s-1,s-2')
    })

    test('a press on the map outside the panel; a press inside it does not', async () => {
      await shown()
      tap(stackButton())

      fireEvent.pointerDown(screen.getByRole('heading', { name: '2 iscas no mesmo ponto' }))
      expect(panel()).not.toBeNull()

      fireEvent.pointerDown(screen.getByTestId('map'))
      expect(panel()).toBeNull()
      expect(lastProps()?.openStack).toBeNull()
    })

    test('tapping the same stack again closes it', async () => {
      await shown()
      tap(stackButton())
      expect(panel()).not.toBeNull()

      tap(stackButton())

      expect(panel()).toBeNull()
      expect(lastProps()?.openStack).toBeNull()
    })

    test('tapping another stack switches to it', async () => {
      await shown([site('s-1', 'Isca 1'), site('s-2', 'Isca 2'), elsewhere('s-3', 'Isca 3'), elsewhere('s-4', 'Isca 4')])
      const [first, second] = screen.getAllByRole('button', { name: '2 iscas no mesmo ponto' })
      tap(first)

      tap(second)

      expect(lastProps()?.openStack).toBe('stack:s-3,s-4')
      expect([...openPanel().querySelectorAll('.stack-panel__name')].map((name) => name.textContent)).toEqual(['Isca 3', 'Isca 4'])
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: '2 iscas no mesmo ponto' }))
    })

    test('a sync that leaves one of the two sites closes the panel', async () => {
      const { store } = await shown()
      tap(stackButton())
      expect(panel()).not.toBeNull()

      await act(async () => {
        await project(store, [site('s-1', 'Isca 1'), site('s-3', 'Isca 3', FAR_LONGITUDE)])
      })

      expect(await screen.findByText('Apiário da Serra · 2 iscas')).toBeTruthy()
      expect(panel()).toBeNull()
      expect(lastProps()?.openStack).toBeNull()
      expect(lastProps()?.stacks).toEqual([])
    })
  })

  describe('the stack panel pans the map (decision Y7-b)', () => {
    const TWO_STACKS = [site('s-1', 'Isca 1'), site('s-2', 'Isca 2'), elsewhere('s-3', 'Isca 3'), elsewhere('s-4', 'Isca 4')]

    test("tapping a stack: reveal once, with that stack's key", async () => {
      await shown()
      expect(handle.reveal).not.toHaveBeenCalled()

      tap(stackButton())

      // jsdom has no layout: every box measures 0.
      expect(handle.reveal.mock.calls).toEqual([['stack:s-1,s-2', { top: 0, bottom: 0 }]])
    })

    test("tapping another stack while one is open: one more reveal, with the new stack's key", async () => {
      await shown(TWO_STACKS)
      const [first, second] = screen.getAllByRole('button', { name: '2 iscas no mesmo ponto' })
      tap(first)

      tap(second)

      expect(handle.reveal.mock.calls).toEqual([
        ['stack:s-1,s-2', { top: 0, bottom: 0 }],
        ['stack:s-3,s-4', { top: 0, bottom: 0 }],
      ])
    })

    test.each([
      ['the X', () => tap(screen.getByRole('button', { name: ptBR.map.stackClose }))],
      ['the same stack again', () => tap(stackButton())],
      ['a press on the map outside it', () => fireEvent.pointerDown(screen.getByTestId('map'))],
    ])('closing it by %s: no new reveal', async (_name, close) => {
      await shown()
      tap(stackButton())
      expect(handle.reveal).toHaveBeenCalledOnce()

      close()

      expect(panel()).toBeNull()
      expect(handle.reveal).toHaveBeenCalledOnce()
    })

    test('a re-render with the same stack open does not pan again', async () => {
      const { geo } = await shown()
      tap(stackButton())

      act(() => geo.emit({ latitude: -27.3, longitude: -49.3, accuracyM: 8 }))

      expect(panel()).not.toBeNull()
      expect(handle.reveal).toHaveBeenCalledOnce()
    })
  })
})

describe('the site panel (slice F4-7)', () => {
  /** s-1 and s-2 stacked at one place; s-3 and s-4 alone, each about 1 km apart. */
  const SITES = [
    site('s-1', 'Isca 1'),
    site('s-2', 'Isca 2'),
    site('s-3', 'Isca 3', FAR_LONGITUDE),
    { ...site('s-4', 'Isca 4', FAR_LONGITUDE), latitude: -27.11 },
  ]

  async function shown(openSiteAtStart: string | null = null) {
    const rendered = await setup((store) => project(store, SITES), null, openSiteAtStart)
    await screen.findByText('Apiário da Serra · 4 iscas')
    return rendered
  }

  const lastProps = () => leafletMap.mock.calls.at(-1)?.[0]
  const sitePanel = (name: string) => screen.queryByRole('region', { name })
  const anySitePanel = () => document.querySelector('.site-panel')
  const marker = (name: string) => screen.getByRole('button', { name: `${name}, Armada` })
  const stackButton = () => screen.getByRole('button', { name: '2 iscas no mesmo ponto' })

  /** A finger's tap: the press (which the screen captures), then the click. */
  function tap(element: Element) {
    fireEvent.pointerDown(element)
    fireEvent.click(element)
  }

  function openPanel(name: string): HTMLElement {
    const found = sitePanel(name)
    if (found === null) throw new Error(`no panel for ${name}`)
    return found
  }

  test('a marker tap opens it: the name as its focused heading, the summary, the map told which site', async () => {
    const { onOpenSiteChange } = await shown()

    tap(marker('Isca 3'))

    const panel = openPanel('Isca 3')
    const heading = within(panel).getByRole('heading', { name: 'Isca 3' })
    expect(document.activeElement).toBe(heading)
    expect(within(panel).getByText('Armada · desde 03/11')).toBeTruthy()
    expect(onOpenSiteChange).toHaveBeenCalledExactlyOnceWith('s-3')
    expect(lastProps()?.openSite).toBe('s-3')
  })

  test('the same marker again closes it; another marker switches to it', async () => {
    const { onOpenSiteChange } = await shown()

    tap(marker('Isca 3'))
    tap(marker('Isca 3'))
    expect(anySitePanel()).toBeNull()
    expect(lastProps()?.openSite).toBeNull()

    tap(marker('Isca 3'))
    tap(marker('Isca 4'))
    expect(sitePanel('Isca 3')).toBeNull()
    expect(document.activeElement).toBe(within(openPanel('Isca 4')).getByRole('heading', { name: 'Isca 4' }))
    expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], [null], ['s-3'], ['s-4']])
  })

  test('a press on a marker does not close it before its click', async () => {
    await shown()
    tap(marker('Isca 3'))

    fireEvent.pointerDown(marker('Isca 4'))

    expect(sitePanel('Isca 3')).not.toBeNull()
  })

  test('the X: closed, and the focus back to its marker', async () => {
    await shown()
    tap(marker('Isca 3'))

    tap(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.map.panelClose }))

    expect(anySitePanel()).toBeNull()
    expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith('s-3')
  })

  test('Escape inside it: closed, and the focus back to the stack its site is in', async () => {
    await shown()
    tap(stackButton())
    tap(screen.getByRole('button', { name: 'Isca 2 Armada · desde 03/11' }))
    expect(lastProps()?.openSite).toBe('s-2')

    fireEvent.keyDown(within(openPanel('Isca 2')).getByRole('button', { name: ptBR.map.panelHistory }), { key: 'Escape' })

    expect(anySitePanel()).toBeNull()
    expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith('stack:s-1,s-2')
  })

  test('a press on the map outside it closes it; a press inside it does not', async () => {
    await shown()
    tap(marker('Isca 3'))

    fireEvent.pointerDown(within(openPanel('Isca 3')).getByRole('heading', { name: 'Isca 3' }))
    expect(sitePanel('Isca 3')).not.toBeNull()

    fireEvent.pointerDown(screen.getByTestId('map'))
    expect(anySitePanel()).toBeNull()
  })

  test('opening a stack closes it', async () => {
    const { onOpenSiteChange } = await shown()
    tap(marker('Isca 3'))

    tap(stackButton())

    expect(anySitePanel()).toBeNull()
    expect(screen.getByRole('region', { name: '2 iscas no mesmo ponto' })).toBeTruthy()
    expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], [null]])
  })

  test('a stacked open site: the map gets its id, and the stack keeps its own openStack', async () => {
    await shown('s-1')

    expect(sitePanel('Isca 1')).not.toBeNull()
    expect(lastProps()?.openSite).toBe('s-1')
    expect(lastProps()?.openStack).toBeNull()
  })

  test('a sync that removes the open site: no panel, and onOpenSiteChange(null) once', async () => {
    const { store, onOpenSiteChange } = await shown()
    tap(marker('Isca 3'))

    await act(async () => {
      await project(store, [site('s-1', 'Isca 1'), site('s-2', 'Isca 2')])
    })

    expect(await screen.findByText('Apiário da Serra · 2 iscas')).toBeTruthy()
    expect(anySitePanel()).toBeNull()
    expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], [null]])
    expect(lastProps()?.openSite).toBeNull()
  })

  test('reveal: with the open site\'s key when it opens, and when it switches', async () => {
    await shown()
    expect(handle.reveal).not.toHaveBeenCalled()

    tap(marker('Isca 3'))
    // jsdom has no layout: every box measures 0.
    expect(handle.reveal).toHaveBeenLastCalledWith('s-3', { top: 0, bottom: 0 })

    tap(stackButton())
    tap(screen.getByRole('button', { name: 'Isca 1 Armada · desde 03/11' }))
    // The site panel, then the stack panel (decision Y7-b), then the stacked site's panel.
    expect(handle.reveal.mock.calls).toEqual([
      ['s-3', { top: 0, bottom: 0 }],
      ['stack:s-1,s-2', { top: 0, bottom: 0 }],
      ['stack:s-1,s-2', { top: 0, bottom: 0 }],
    ])
  })

  test.each([
    ['s-4', 's-4'],
    ['s-2', 'stack:s-1,s-2'],
  ])('reveal: mounted with %s already open (back from Record or Site), with key %s', async (open, key) => {
    await shown(open)

    expect(handle.reveal).toHaveBeenCalledExactlyOnceWith(key, { top: 0, bottom: 0 })
  })

  test('a type button calls onRecord with the site and the type; "Ver histórico completo" calls onOpenHistory', async () => {
    const { onRecord, onOpenHistory } = await shown()
    tap(marker('Isca 3'))
    const panel = openPanel('Isca 3')

    tap(within(panel).getByRole('button', { name: ptBR.sites.eventTypes.INSPECTED }))
    tap(within(panel).getByRole('button', { name: ptBR.map.panelHistory }))

    expect(onRecord).toHaveBeenCalledExactlyOnceWith('s-3', 'INSPECTED')
    expect(onOpenHistory).toHaveBeenCalledExactlyOnceWith('s-3')
    // The map writes nothing: the panel only navigates.
    expect(sitePanel('Isca 3')).not.toBeNull()
  })
})

describe('the site panel content (slice F4-7)', () => {
  const REJECTION = { status: 409, code: 'INVALID_EVENT_SEQUENCE' } as const

  /** A local date and time as a history instant: the expected texts hold in any time zone. */
  function at(day: number, hour = 10): HistoryInstant {
    const instant = toHistoryInstant(new Date(2026, 10, day, hour, 0).toISOString())
    if (instant === null) throw new Error('not an instant')
    return instant
  }

  function event(id: string, type: BaitSiteEventType, occurredAt: HistoryInstant): LocalEvent {
    return { id, projectId: P, baitSiteId: 's-1', type, occurredAt, speciesId: null, identifiedEventId: null, recordedAt: '2026-11-20T12:00:00Z' }
  }

  /** Project "Apiário da Serra" with s-1 "Isca 1" and these events, its panel open. */
  async function panelWith(events: LocalEvent[], more: (store: LocalStore) => Promise<void> = async () => {}) {
    const rendered = await setup(async (store) => {
      await store.replaceProjects([{ id: P, name: 'Apiário da Serra', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' }])
      await store.replaceProjectSnapshot(P, { baitSites: [site('s-1', 'Isca 1')], events, species: [] })
      await more(store)
    }, null, 's-1')
    const panel = await screen.findByRole('region', { name: 'Isca 1' })
    return { ...rendered, panel }
  }

  const TYPE_LABELS = new Set<string>(Object.values(ptBR.sites.eventTypes))
  const typeButtons = (panel: HTMLElement) =>
    within(panel)
      .queryAllByRole('button')
      .map((button) => button.textContent ?? '')
      .filter((label) => TYPE_LABELS.has(label))
  const recentRows = (panel: HTMLElement) => within(panel).queryAllByRole('listitem').map((item) => item.textContent)

  test('the status line: the status mark, then siteSummary', async () => {
    const { panel } = await panelWith([event('e-1', 'INSTALLED', at(3)), event('e-2', 'CAPTURED', at(10))])

    const line = within(panel).getByText('Capturada · desde 10/11')
    expect(line.firstElementChild?.classList.contains('status-mark--captured')).toBe(true)
  })

  test.each([
    ['active', [event('e-1', 'INSTALLED', at(3)), event('e-2', 'ACTIVITY', at(5))], ['Atividade', 'Captura', 'Retirada', 'Inspeção']],
    ['captured', [event('e-1', 'INSTALLED', at(3)), event('e-2', 'CAPTURED', at(10))], ['Perda', 'Coleta', 'Inspeção']],
    ['empty', [], ['Instalação']],
  ])("%s: the recordable types, in recordableEventTypes' order", async (_name, events, labels) => {
    const { panel } = await panelWith(events)

    expect(within(panel).getByRole('heading', { name: ptBR.sites.recordHeading })).toBeTruthy()
    expect(typeButtons(panel)).toEqual(labels)
  })

  test('a site rejection: its text and the panel hint, no type button', async () => {
    const { panel } = await panelWith([event('e-1', 'INSTALLED', at(3))], async (store) => {
      const item = await store.enqueue({
        kind: 'recordEvent',
        projectId: P,
        baitSiteId: 's-1',
        eventId: 'e-2',
        type: 'INSPECTED',
        occurredAt: at(12, 15),
        speciesId: null,
        identifiedEventId: null,
      })
      await store.markRejected(item.seq, REJECTION)
    })

    expect(within(panel).getByText('Não foi possível salvar: Inspeção de 12/11, 15:00.')).toBeTruthy()
    expect(within(panel).getByText(ptBR.map.panelRejectionHint)).toBeTruthy()
    expect(typeButtons(panel)).toEqual([])
    expect(within(panel).queryByRole('heading', { name: ptBR.sites.recordHeading })).toBeNull()
  })

  test('a project rejection: its text, no type button', async () => {
    const { panel } = await panelWith([event('e-1', 'INSTALLED', at(3))], async (store) => {
      const item = await store.enqueue({ kind: 'createProject', projectId: P, name: 'Apiário da Serra' })
      await store.markRejected(item.seq, REJECTION)
    })

    expect(within(panel).getByText(ptBR.sites.projectRejected)).toBeTruthy()
    expect(within(panel).queryByText(ptBR.map.panelRejectionHint)).toBeNull()
    expect(typeButtons(panel)).toEqual([])
  })

  test('an invalid history: no type button, "Histórico inválido" in the status line', async () => {
    const { panel } = await panelWith([event('e-1', 'INSTALLED', at(3)), event('e-2', 'LOST', at(4))])

    expect(within(panel).getByText('Histórico inválido · desde 04/11')).toBeTruthy()
    expect(typeButtons(panel)).toEqual([])
    expect(within(panel).queryByRole('heading', { name: ptBR.sites.recordHeading })).toBeNull()
  })

  test('the latest events: three of five, newest first, no "Anular"', async () => {
    const { panel } = await panelWith([
      event('e-1', 'INSTALLED', at(3)),
      event('e-2', 'ACTIVITY', at(5)),
      event('e-3', 'INSPECTED', at(6)),
      event('e-4', 'INSPECTED', at(7)),
      event('e-5', 'CAPTURED', at(10)),
    ])

    expect(within(panel).getByRole('heading', { name: ptBR.map.panelRecent })).toBeTruthy()
    expect(recentRows(panel)).toEqual(['Captura · 10/11, 10:00', 'Inspeção · 07/11, 10:00', 'Inspeção · 06/11, 10:00'])
    expect(within(panel).queryByRole('button', { name: ptBR.sites.voidAction })).toBeNull()
  })

  test('no event: "Nenhum registro"', async () => {
    const { panel } = await panelWith([])

    expect(recentRows(panel)).toEqual([])
    expect(within(panel).getByText(ptBR.sites.emptyHistory)).toBeTruthy()
  })
})
