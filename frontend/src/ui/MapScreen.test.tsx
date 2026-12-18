import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useImperativeHandle, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { BaitSiteEventType } from '../core/baitSiteStateMachine'
import { createFakeLocalStore } from '../core/fakeLocalStore'
import { trueHeading } from '../core/heading'
import { toHistoryInstant, type HistoryInstant } from '../core/historyOrder'
import type { LocalCommands } from '../core/localCommands'
import { createProjectViewCache } from '../core/localMerge'
import type { LocalBaitSite, LocalEvent, LocalStore } from '../core/localStore'
import type { GeoReading, HeadingPermission } from '../core/ports'
import { createFakeGeolocation } from './fakeGeolocation'
import { createFakeHeading } from './fakeHeading'
import { createFakeLocalSession } from './fakeLocalSession'
import { ptBR } from './i18n/pt-BR'
import { createCompassPermission } from './map/compassPermission'
import { declinationDeg } from './map/declination'
import type { LeafletMapHandle, LeafletMapProps } from './map/LeafletMap'
import { MAP_ITEM_ATTRIBUTE } from './map/mapGroups'
import type { MapView } from './map/mapMarkers'
import MapScreen from './MapScreen'

// jsdom cannot draw a map, and LeafletMap.test.tsx covers the real one: here it is a double
// that shows one button per marker and one per stack (slices F4-6 and F4-7, each carrying the
// map item attribute like the real ones), records the props it gets (openSite and
// itemsInteractive included) and hands a fake handle to the ref (slice F4-3), with reveal,
// bringIntoView, focusItem, pointAt and placeAt spies. Its container has the real one's class, leaflet-map.
// The only module mock of slice F4-1. Its centre is Blumenau (slice F4-5); pointAt always
// answers AIMED (slice F5-1). Its buttons call onSelect even when itemsInteractive is false:
// the real map's refusal is LeafletMap.test.tsx's to check, the screen's own guard is this one's.
const AIMED = vi.hoisted(() => ({ latitude: -27.2468, longitude: -49.1357 }))
const leafletMap = vi.hoisted(() => vi.fn<(props: LeafletMapProps) => void>())
const handle = vi.hoisted(() => ({
  centerOn: vi.fn<LeafletMapHandle['centerOn']>(),
  touchedByUser: vi.fn<LeafletMapHandle['touchedByUser']>(() => false),
  center: vi.fn<LeafletMapHandle['center']>(() => ({ latitude: -26.92, longitude: -49.07 })),
  pointAt: vi.fn<LeafletMapHandle['pointAt']>(() => AIMED),
  placeAt: vi.fn<LeafletMapHandle['placeAt']>(),
  focusItem: vi.fn<LeafletMapHandle['focusItem']>(),
  reveal: vi.fn<LeafletMapHandle['reveal']>(),
  bringIntoView: vi.fn<LeafletMapHandle['bringIntoView']>(),
}))

vi.mock('./map/LeafletMap', () => ({
  default: function FakeLeafletMap(props: LeafletMapProps) {
    leafletMap(props)
    useImperativeHandle(props.ref, () => handle, [])
    return (
      <div data-testid="map" className="leaflet-map">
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

interface SetupOptions {
  /** App's compass on/off at start: on, as App starts it (decision Z2 of slice F5-1). */
  compassOn?: boolean
  /** The New site mode open at mount, with this suggested name (slice F5-1). */
  newSite?: string | null
  /** The open site at mount came from the Lista (decision AA5 of slice F5-2a). */
  fromList?: boolean
}

async function setup(
  prepare: (store: LocalStore) => Promise<void> = async () => {},
  savedView: MapView | null = null,
  openSiteAtStart: string | null = null,
  { compassOn: compassOnAtStart = true, newSite: newSiteAtStart = null, fromList: fromListAtStart = false }: SetupOptions = {},
) {
  leafletMap.mockClear()
  handle.centerOn.mockClear()
  handle.focusItem.mockClear()
  handle.reveal.mockClear()
  handle.bringIntoView.mockClear()
  handle.placeAt.mockClear()
  handle.pointAt.mockClear()
  handle.touchedByUser.mockReset()
  handle.touchedByUser.mockReturnValue(false)
  const store = createFakeLocalStore()
  await prepare(store)
  const onOpenSiteChange = vi.fn<(baitSiteId: string | null) => void>()
  const onOpenSiteShown = vi.fn<() => void>()
  const onViewChange = vi.fn<(view: MapView) => void>()
  const onNewSiteClose = vi.fn<() => void>()
  const createBaitSite = vi.fn<LocalCommands['createBaitSite']>(async () => 'queued')
  const recordEvent = vi.fn<LocalCommands['recordEvent']>(async () => 'queued')
  const voidEvent = vi.fn<LocalCommands['voidEvent']>(async () => 'queued')
  const session = createFakeLocalSession()
  const geo = createFakeGeolocation()
  const heading = createFakeHeading()
  const compassPermission = createCompassPermission(heading.port)
  const view = createProjectViewCache(store)(P)
  const controls: { openNewSite: (suggestedName: string) => void } = { openNewSite: () => {} }
  // The compass's on/off and tap, the open site and the New site mode belong to App: here
  // states, as App's.
  function Harness() {
    const [compassOn, setCompassOn] = useState(compassOnAtStart)
    const [compassTapped, setCompassTapped] = useState(false)
    const [openSiteId, setOpenSiteId] = useState(openSiteAtStart)
    const [fromList, setFromList] = useState(fromListAtStart)
    const [newSite, setNewSite] = useState(newSiteAtStart === null ? null : { suggestedName: newSiteAtStart })
    // As App's +: the mode opens and the site panel closes, in one update.
    controls.openNewSite = (suggestedName) => {
      setOpenSiteId(null)
      setNewSite({ suggestedName })
    }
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
          setFromList(false)
        }}
        openSiteFromList={fromList}
        onOpenSiteShown={() => {
          onOpenSiteShown()
          setFromList(false)
        }}
        geolocation={geo.port}
        heading={heading.port}
        compassPermission={compassPermission}
        compassOn={compassOn}
        onCompassChange={setCompassOn}
        compassTapped={compassTapped}
        onCompassTapped={() => setCompassTapped(true)}
        newSite={newSite}
        onNewSiteClose={() => {
          onNewSiteClose()
          setNewSite(null)
        }}
        commands={{ createBaitSite, recordEvent, voidEvent }}
        local={session}
      />
    )
  }
  const result = render(<Harness />)
  return {
    store,
    onOpenSiteChange,
    onOpenSiteShown,
    onViewChange,
    onNewSiteClose,
    createBaitSite,
    recordEvent,
    voidEvent,
    local: session,
    geo,
    heading,
    compassPermission,
    openNewSite: (suggestedName: string) => act(() => controls.openNewSite(suggestedName)),
    unmount: result.unmount,
  }
}

// The h1 is the project line; "MarkCamp" is the brand's text (decision II1 of slice F5-3b).
test('(j10) loading first, then the header: MarkCamp, and the project name and its number of sites as the h1', async () => {
  await setup((store) => project(store, [site('s-1', 'Isca 1'), site('s-2', 'Isca 2')]))

  expect(screen.getByText(ptBR.sites.loading)).toBeTruthy()
  expect(await screen.findByRole('heading', { level: 1, name: 'Apiário da Serra · 2 iscas' })).toBeTruthy()
  expect(screen.getByText(ptBR.appTitle).tagName).toBe('P')
  expect(screen.queryByRole('heading', { name: ptBR.appTitle })).toBeNull()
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

describe('the compass (slices F4-5 and F5-1)', () => {
  /**
   * The map's project with one site, shown, then fake timers (they fake animation frames too).
   * The compass off unless told otherwise: most of these tests turn it on with the button.
   */
  async function shown(compassOn = false) {
    const rendered = await setup((store) => project(store, [site('s-1', 'Isca 1')]), null, null, { compassOn })
    await screen.findByText('Apiário da Serra · 1 isca')
    vi.useFakeTimers()
    return rendered
  }

  /**
   * On and 'unknown', with the request of the map opening (decision Z6 of slice F5-1b) answered
   * 'needsGesture', as Safari outside a gesture, and enable() cleared: the taps ask from here.
   */
  async function shownNotAsked() {
    const rendered = await shown(true)
    expect(rendered.heading.enable).toHaveBeenCalledOnce()
    await act(async () => {
      rendered.heading.answer('needsGesture')
    })
    rendered.heading.enable.mockClear()
    return rendered
  }

  const compassButton = () => screen.getByRole('button', { name: ptBR.map.compass })
  const lastProps = () => leafletMap.mock.calls.at(-1)?.[0]
  const notice = () => screen.queryByRole('status')
  const pressed = () => compassButton().getAttribute('aria-pressed')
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

  /** On by the button, and one heading delivered. */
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

  test('on, as App starts it: pressed, the rose N up; enable() once with no tap (Z6 of slice F5-1b), no listening before an answer', async () => {
    const rendered = await shown(true)

    expect(compassButton().getAttribute('aria-label')).toBe('Bússola')
    expect(pressed()).toBe('true')
    expect(rose().getAttribute('transform')).toBeNull()
    expect(rendered.heading.enable).toHaveBeenCalledOnce()
    expect(rendered.heading.watch).not.toHaveBeenCalled()
  })

  describe('the first tap on the map asks (decision Z3 of slice F5-1)', () => {
    test.each([
      ['touchend', (element: HTMLElement) => fireEvent.touchEnd(element)],
      ['click', (element: HTMLElement) => fireEvent.click(element)],
    ])('a %s on the map, on and unknown: enable() inside it; granted: listening, no notice', async (_name, tap) => {
      const rendered = await shownNotAsked()

      tap(screen.getByTestId('map'))
      expect(rendered.heading.enable).toHaveBeenCalledOnce()
      await act(async () => {
        rendered.heading.answer('granted')
      })

      expect(rendered.heading.activeCount()).toBe(1)
      expect(pressed()).toBe('true')
      expect(notice()).toBeNull()
    })

    test('a tap is touchend then click: one enable() while the first is pending', async () => {
      const rendered = await shownNotAsked()

      fireEvent.touchEnd(screen.getByTestId('map'))
      fireEvent.click(screen.getByTestId('map'))

      expect(rendered.heading.enable).toHaveBeenCalledOnce()
    })

    test("'needsGesture' (Safari, not a gesture): nothing; the next tap asks again", async () => {
      const rendered = await shownNotAsked()

      fireEvent.touchEnd(screen.getByTestId('map'))
      await act(async () => {
        rendered.heading.answer('needsGesture')
      })
      expect(pressed()).toBe('true')
      expect(rendered.compassPermission.getSnapshot()).toBe('unknown')

      fireEvent.click(screen.getByTestId('map'))
      expect(rendered.heading.enable).toHaveBeenCalledTimes(2)
    })

    test("'denied': off, with no notice; later taps do not ask again", async () => {
      const rendered = await shownNotAsked()

      fireEvent.click(screen.getByTestId('map'))
      await act(async () => {
        rendered.heading.answer('denied')
      })

      expect(pressed()).toBe('false')
      expect(notice()).toBeNull()
      fireEvent.touchEnd(screen.getByTestId('map'))
      fireEvent.click(screen.getByTestId('map'))
      expect(rendered.heading.enable).toHaveBeenCalledOnce()
    })

    test('a tap on the compass button does not ask from the map: on and unknown, it only turns off', async () => {
      const rendered = await shownNotAsked()

      // On the rose inside the button too: a finger's tap is touchend, then click.
      fireEvent.touchEnd(rose())
      fireEvent.click(rose())

      expect(rendered.heading.enable).not.toHaveBeenCalled()
      expect(pressed()).toBe('false')
    })

    test('off: a tap on the map does not ask', async () => {
      const rendered = await shown(false)

      fireEvent.touchEnd(screen.getByTestId('map'))
      fireEvent.click(screen.getByTestId('map'))

      expect(rendered.heading.enable).not.toHaveBeenCalled()
    })

    test('turned on by itself (no tap on the button), no heading for 3 s: off, silently (Z5)', async () => {
      const rendered = await shownNotAsked()
      fireEvent.click(screen.getByTestId('map'))
      await act(async () => {
        rendered.heading.answer('granted')
      })

      act(() => vi.advanceTimersByTime(3000))

      expect(pressed()).toBe('false')
      expect(notice()).toBeNull()
      expect(rendered.heading.activeCount()).toBe(0)
    })
  })

  test('off, a tap on the button calls enable() once; granted: pressed, listening', async () => {
    const rendered = await shown()
    expect(pressed()).toBe('false')

    fireEvent.touchEnd(compassButton())
    fireEvent.click(compassButton())
    expect(rendered.heading.enable).toHaveBeenCalledOnce()
    await act(async () => {
      rendered.heading.answer('granted')
    })

    expect(pressed()).toBe('true')
    expect(rendered.heading.activeCount()).toBe(1)
  })

  test.each([
    ['denied', ptBR.map.compassDenied],
    ['unsupported', ptBR.map.compassMissing],
  ] as const)('%s after a tap on the button: the notice, and the button stays off', async (permission, text) => {
    const rendered = await shown()

    await tapAndAnswer(rendered, permission)

    expect(notice()?.textContent).toBe(text)
    expect(pressed()).toBe('false')
  })

  test('no heading for 3 s after a tap on the button: "Este aparelho não tem bússola." and off again', async () => {
    const rendered = await shown()
    await tapAndAnswer(rendered, 'granted')

    act(() => vi.advanceTimersByTime(3000))

    expect(notice()?.textContent).toBe(ptBR.map.compassMissing)
    expect(pressed()).toBe('false')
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

  test('landscape while on, after a tap on the button: "Gire o celular…", the rose faded; back to portrait the notice goes at once', async () => {
    const turn = stubOrientation()
    const rendered = await delivering()

    turn('landscape')

    expect(notice()?.textContent).toBe(ptBR.map.compassLandscape)
    expect(compassButton().classList.contains('map-compass--landscape')).toBe(true)
    expect(pressed()).toBe('true')
    expect(lastProps()?.heading).toBeNull()
    expect(rendered.heading.activeCount()).toBe(0)

    turn('portrait')

    expect(notice()).toBeNull()
    expect(compassButton().classList.contains('map-compass--landscape')).toBe(false)
    expect(rendered.heading.activeCount()).toBe(1)
  })

  test('landscape while on, the button never tapped (Z5): the rose fades and the cone goes, with no notice', async () => {
    const turn = stubOrientation()
    const rendered = await shownNotAsked()
    fireEvent.click(screen.getByTestId('map'))
    await act(async () => {
      rendered.heading.answer('granted')
    })

    turn('landscape')

    expect(notice()).toBeNull()
    expect(compassButton().classList.contains('map-compass--landscape')).toBe(true)
    expect(lastProps()?.heading).toBeNull()
    expect(rendered.heading.activeCount()).toBe(0)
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

  // The Lista's rows are the same component (decision HH1 of slice F5-3a): ProjectScreen.test.tsx (h1).
  test('(h5) each row is a SiteRow: one button named by the name and the summary, the status mark in it', async () => {
    await shown()

    tap(stackButton())

    const items = within(openPanel()).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    for (const [index, item] of items.entries()) {
      const [button, ...others] = within(item).getAllByRole('button')
      expect(others).toEqual([])
      expect(button?.classList.contains('site-row')).toBe(true)
      expect(button?.querySelector('.status-mark')).not.toBeNull()
      expect(within(item).getByRole('button', { name: `Isca ${index + 1} Armada · desde 03/11` })).toBe(button)
    }
  })

  test("rows in the view's order, not by name", async () => {
    // The view is in id order; by name "Isca 10" would come before "Isca 9".
    await shown([site('s-1', 'Isca 9'), site('s-2', 'Isca 10')])

    tap(stackButton())

    const names = [...openPanel().querySelectorAll('.site-row__name')].map((name) => name.textContent)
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
      expect([...openPanel().querySelectorAll('.site-row__name')].map((name) => name.textContent)).toEqual(['Isca 3', 'Isca 4'])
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
  /** The site panel's form for an inspection (slice F5-2b): its title names the panel. */
  const formPanel = () => screen.getByRole('region', { name: ptBR.sites.recordTitles.INSPECTED })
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

  test('a sync that removes the open site: no panel, onOpenSiteChange(null) once, and no React error', async () => {
    // Its own spy, not a global one: React reports "Cannot update a component while rendering
    // a different component" through console.error, so calling onOpenSiteChange(null) while
    // rendering instead of in the effect fails here (the gap left open by slice F4-7).
    const consoleError = vi.spyOn(console, 'error')
    try {
      const { store, onOpenSiteChange } = await shown()
      tap(marker('Isca 3'))

      await act(async () => {
        await project(store, [site('s-1', 'Isca 1'), site('s-2', 'Isca 2')])
      })

      expect(await screen.findByText('Apiário da Serra · 2 iscas')).toBeTruthy()
      expect(anySitePanel()).toBeNull()
      expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], [null]])
      expect(lastProps()?.openSite).toBeNull()
      expect(consoleError).not.toHaveBeenCalled()
    } finally {
      consoleError.mockRestore()
    }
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
  ])('reveal: mounted with %s already open (not from the Lista), with key %s', async (open, key) => {
    await shown(open)

    expect(handle.reveal).toHaveBeenCalledExactlyOnceWith(key, { top: 0, bottom: 0 })
  })

  test('a type button opens the form in the same panel: no other site, no pan again', async () => {
    const { onOpenSiteChange } = await shown()
    tap(marker('Isca 3'))

    tap(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.sites.eventTypes.INSPECTED }))

    expect(formPanel()).not.toBeNull()
    expect(within(formPanel()).getByText('Isca 3')).toBeTruthy()
    expect(onOpenSiteChange.mock.calls).toEqual([['s-3']])
    expect(handle.reveal).toHaveBeenCalledOnce()
  })

  describe('the form in the panel (slice F5-2b)', () => {
    /** The marker of Isca 3, then its form for an inspection. */
    async function formOpen() {
      const rendered = await shown()
      tap(marker('Isca 3'))
      tap(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.sites.eventTypes.INSPECTED }))
      expect(formPanel()).not.toBeNull()
      return rendered
    }

    const cancel = () => tap(within(formPanel()).getByRole('button', { name: ptBR.projects.cancel }))
    const finishNotice = () => screen.queryByText(ptBR.map.finishRecord)

    test('(n3) a press on the map keeps it; back in compact, a press closes the panel again', async () => {
      const { onOpenSiteChange } = await formOpen()

      fireEvent.pointerDown(screen.getByTestId('map'))
      expect(formPanel()).not.toBeNull()
      expect(onOpenSiteChange.mock.calls).toEqual([['s-3']])

      cancel()
      fireEvent.pointerDown(screen.getByTestId('map'))
      expect(anySitePanel()).toBeNull()
    })

    test('(n4) another site or a stack: the notice, the same site\'s form with what was chosen; after Cancelar, the tap switches', async () => {
      const { onOpenSiteChange } = await formOpen()
      tap(within(formPanel()).getByRole('button', { name: ptBR.sites.changeDate }))
      fireEvent.change(within(formPanel()).getByLabelText(ptBR.sites.dateLabel), { target: { value: '2026-11-05T08:15' } })

      tap(marker('Isca 4'))

      expect(finishNotice()?.getAttribute('role')).toBe('status')
      expect(within(formPanel()).getByText('Isca 3')).toBeTruthy()
      expect(within(formPanel()).getByLabelText<HTMLInputElement>(ptBR.sites.dateLabel).value).toBe('2026-11-05T08:15')
      expect(lastProps()?.openSite).toBe('s-3')
      expect(lastProps()?.itemsInteractive).toBe(true)

      tap(stackButton())

      expect(finishNotice()).not.toBeNull()
      expect(screen.queryByRole('region', { name: '2 iscas no mesmo ponto' })).toBeNull()
      expect(formPanel()).not.toBeNull()
      expect(onOpenSiteChange.mock.calls).toEqual([['s-3']])

      cancel()
      tap(marker('Isca 4'))
      expect(openPanel('Isca 4')).toBeTruthy()
      expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], ['s-4']])
    })

    test('(n4) the open site\'s own marker: the notice too, the form stays', async () => {
      await formOpen()

      tap(marker('Isca 3'))

      expect(finishNotice()).not.toBeNull()
      expect(formPanel()).not.toBeNull()
    })

    test('(n4) the notice goes on the next press, and after 6 s', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await formOpen()

      tap(marker('Isca 4'))
      fireEvent.pointerDown(screen.getByTestId('map'))
      expect(finishNotice()).toBeNull()

      tap(marker('Isca 4'))
      act(() => vi.advanceTimersByTime(6000))
      expect(finishNotice()).toBeNull()
      expect(formPanel()).not.toBeNull()
    })

    test('(n5) the notice while the form is open: at the top, at the measured history top (jsdom: 12 px)', async () => {
      await formOpen()

      tap(marker('Isca 4'))

      const notice = finishNotice()
      expect(notice?.classList.contains('map-notice--top')).toBe(true)
      expect(notice?.style.top).toBe('12px')
    })

    test("(g4) a press on the form's error box (EE4) keeps the panel and the form", async () => {
      const { recordEvent, onOpenSiteChange } = await formOpen()
      recordEvent.mockImplementation(async () => ({ kind: 'invalidSequence', reason: null }))
      tap(within(formPanel()).getByRole('button', { name: ptBR.sites.save }))
      const alert = await screen.findByRole('alert')
      expect(formPanel().contains(alert)).toBe(false)

      fireEvent.pointerDown(alert)

      expect(formPanel()).not.toBeNull()
      expect(screen.getByRole('alert')).toBe(alert)
      expect(onOpenSiteChange.mock.calls).toEqual([['s-3']])
    })

    test('the map screen is marked while the form is open, and not after', async () => {
      await formOpen()
      const main = document.querySelector('main.map-screen')

      expect(main?.classList.contains('map-screen--recording')).toBe(true)
      cancel()
      expect(main?.classList.contains('map-screen--recording')).toBe(false)
    })

    test('(e) the site removed by a sync and opened again: compact, and a press on the map closes it again', async () => {
      const { store } = await formOpen()

      await act(async () => {
        await project(store, SITES.filter((candidate) => candidate.id !== 's-3'))
      })
      await screen.findByText('Apiário da Serra · 3 iscas')
      expect(anySitePanel()).toBeNull()
      await act(async () => {
        await project(store, SITES)
      })
      await screen.findByText('Apiário da Serra · 4 iscas')

      tap(marker('Isca 3'))
      expect(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.map.panelHistory })).toBeTruthy()
      expect(document.querySelector('main.map-screen--recording')).toBeNull()

      fireEvent.pointerDown(screen.getByTestId('map'))
      expect(anySitePanel()).toBeNull()
    })

    describe('DD1: a rejection on the open site closes its form', () => {
      /** A rejected inspection of s-3, queued from this device: its rejection's seq. */
      async function rejectIsca3(store: LocalStore): Promise<number> {
        const occurredAt = toHistoryInstant('2026-11-12T15:00:00Z')
        if (occurredAt === null) throw new Error('not an instant')
        const item = await store.enqueue({
          kind: 'recordEvent',
          projectId: P,
          baitSiteId: 's-3',
          eventId: 's-3-inspected',
          type: 'INSPECTED',
          occurredAt,
          speciesId: null,
          identifiedEventId: null,
        })
        await store.markRejected(item.seq, { status: 409, code: 'INVALID_EVENT_SEQUENCE' })
        return item.seq
      }

      /** The form of Isca 3 open, then a rejection on Isca 3: its panel back in compact. */
      async function rejectedWhileOpen() {
        const rendered = await formOpen()
        let seq = 0
        await act(async () => {
          seq = await rejectIsca3(rendered.store)
        })
        await waitFor(() => expect(within(openPanel('Isca 3')).getByText(ptBR.map.panelRejectionHint)).toBeTruthy())
        return { ...rendered, seq }
      }

      test('(d3) not marked; a press on the map closes the panel', async () => {
        await rejectedWhileOpen()

        expect(screen.queryByRole('region', { name: ptBR.sites.recordTitles.INSPECTED })).toBeNull()
        expect(document.querySelector('main.map-screen--recording')).toBeNull()

        fireEvent.pointerDown(screen.getByTestId('map'))
        expect(anySitePanel()).toBeNull()
      })

      test('(d3) another site: it switches, with no "Salve ou cancele…" notice', async () => {
        const { onOpenSiteChange } = await rejectedWhileOpen()

        tap(marker('Isca 4'))

        expect(finishNotice()).toBeNull()
        expect(openPanel('Isca 4')).toBeTruthy()
        expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], ['s-4']])
      })

      test('(d4) the rejection resolved while compact: still compact, not marked; a press on the map closes it', async () => {
        const { store, seq } = await rejectedWhileOpen()

        await act(async () => {
          await store.discard(seq)
        })
        await waitFor(() => expect(within(openPanel('Isca 3')).queryByText(ptBR.map.panelRejectionHint)).toBeNull())

        expect(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.sites.eventTypes.INSPECTED })).toBeTruthy()
        expect(screen.queryByRole('region', { name: ptBR.sites.recordTitles.INSPECTED })).toBeNull()
        expect(document.querySelector('main.map-screen--recording')).toBeNull()

        fireEvent.pointerDown(screen.getByTestId('map'))
        expect(anySitePanel()).toBeNull()
      })
    })

    describe('(n8) the keyboard lift (BB4)', () => {
      let viewport: EventTarget & { height: number; offsetTop: number }

      beforeEach(() => {
        viewport = Object.assign(new EventTarget(), { height: 100, offsetTop: 0 })
        vi.stubGlobal('visualViewport', viewport)
        // jsdom has no layout: the map screen's bottom is 400 here, every other box 0.
        const original = Element.prototype.getBoundingClientRect
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
          if (!this.classList.contains('map-screen')) return original.call(this)
          return { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400, toJSON: () => ({}) }
        })
      })

      afterEach(() => {
        vi.restoreAllMocks()
      })

      const lift = () => document.querySelector<HTMLElement>('main.map-screen')?.style.getPropertyValue('--keyboard-lift')

      test('set while the form is open, following the visual viewport; removed when it closes', async () => {
        await shown()
        tap(marker('Isca 3'))
        expect(lift()).toBe('')

        tap(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.sites.eventTypes.INSPECTED }))
        expect(lift()).toBe('300px')

        viewport.height = 250
        act(() => {
          viewport.dispatchEvent(new Event('resize'))
        })
        expect(lift()).toBe('150px')

        cancel()
        expect(lift()).toBe('')
      })
    })
  })

  describe('the full history (slice F5-2a)', () => {
    async function historyOpen() {
      const rendered = await shown()
      tap(marker('Isca 3'))
      tap(within(openPanel('Isca 3')).getByRole('button', { name: ptBR.map.panelHistory }))
      expect(within(openPanel('Isca 3')).getByRole('heading', { name: ptBR.sites.historyHeading })).toBeTruthy()
      return rendered
    }

    test('"Ver histórico completo" stays on the map, in the same panel, and does not pan again', async () => {
      const { onOpenSiteChange } = await historyOpen()

      expect(openPanel('Isca 3').classList.contains('site-panel--history')).toBe(true)
      expect(onOpenSiteChange.mock.calls).toEqual([['s-3']])
      expect(handle.reveal).toHaveBeenCalledOnce()
    })

    test('a press on the map with the history open closes the panel', async () => {
      const { onOpenSiteChange } = await historyOpen()

      fireEvent.pointerDown(screen.getByTestId('map'))

      expect(anySitePanel()).toBeNull()
      expect(onOpenSiteChange).toHaveBeenLastCalledWith(null)
    })

    test('a press inside the history does not close it', async () => {
      await historyOpen()

      fireEvent.pointerDown(within(openPanel('Isca 3')).getByRole('heading', { name: ptBR.sites.historyHeading }))

      expect(openPanel('Isca 3').classList.contains('site-panel--history')).toBe(true)
    })

    test('(g5) no inline top: the history has the panel\'s one height (EE3 of slice F5-2c)', async () => {
      await historyOpen()

      expect(openPanel('Isca 3').style.top).toBe('')
      expect(openPanel('Isca 3').getAttribute('style')).toBeNull()
    })

    test('the history writes through the map: a delete calls voidEvent with the project, the site and the event', async () => {
      const { voidEvent } = await historyOpen()
      const panel = openPanel('Isca 3')

      tap(within(panel).getByRole('button', { name: ptBR.sites.voidAction }))
      tap(within(panel).getByRole('button', { name: ptBR.sites.confirmVoid }))

      expect(voidEvent).toHaveBeenCalledOnce()
      const [projectId, voidedSite, eventId] = voidEvent.mock.calls[0] ?? []
      expect([projectId, voidedSite?.id, eventId]).toEqual([P, 's-3', 's-3-installed'])
    })
  })

  describe('a site opened from the Lista (decision AA5 of slice F5-2a)', () => {
    const HERE: GeoReading = { latitude: -27.3, longitude: -49.3, accuracyM: 8 }

    test('bringIntoView once with its key, the insets and 18, then onOpenSiteShown; no reveal; no jump to the position', async () => {
      const { onOpenSiteShown, geo } = await setup((store) => project(store, SITES), null, 's-4', { fromList: true })
      await screen.findByText('Apiário da Serra · 4 iscas')

      expect(handle.bringIntoView).toHaveBeenCalledExactlyOnceWith('s-4', { top: 0, bottom: 0 }, 18)
      expect(onOpenSiteShown).toHaveBeenCalledOnce()
      expect(handle.reveal).not.toHaveBeenCalled()

      act(() => geo.emit(HERE))
      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('a stacked site: its stack key', async () => {
      await setup((store) => project(store, SITES), null, 's-2', { fromList: true })
      await screen.findByText('Apiário da Serra · 4 iscas')

      expect(handle.bringIntoView).toHaveBeenCalledExactlyOnceWith('stack:s-1,s-2', { top: 0, bottom: 0 }, 18)
    })

    test('a later switch of site reveals as before', async () => {
      await setup((store) => project(store, SITES), null, 's-4', { fromList: true })
      await screen.findByText('Apiário da Serra · 4 iscas')

      tap(marker('Isca 3'))

      expect(handle.reveal).toHaveBeenCalledExactlyOnceWith('s-3', { top: 0, bottom: 0 })
      expect(handle.bringIntoView).toHaveBeenCalledOnce()
    })

    test('without it: reveal as today, no bringIntoView, and the U5-b jump', async () => {
      const { geo } = await shown('s-4')

      expect(handle.reveal).toHaveBeenCalledExactlyOnceWith('s-4', { top: 0, bottom: 0 })
      expect(handle.bringIntoView).not.toHaveBeenCalled()
      act(() => geo.emit(HERE))
      expect(handle.centerOn).toHaveBeenCalledOnce()
    })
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
  /** Compact's rows as "type · detail" (EE3 of slice F5-2c). */
  const recentRows = (panel: HTMLElement) =>
    within(panel)
      .queryAllByRole('listitem')
      .map((item) => `${item.querySelector('.recent__title')?.textContent} · ${item.querySelector('.recent__detail')?.textContent}`)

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

  test('a site rejection: its text, the hint, Tentar de novo and Descartar in the alert box; no type button', async () => {
    let seq = 0
    const { panel, local } = await panelWith([event('e-1', 'INSTALLED', at(3))], async (store) => {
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
      seq = item.seq
    })

    const alert = within(panel).getByText('Não foi possível salvar: Inspeção de 12/11, 15:00.').parentElement
    if (alert === null) throw new Error('no alert box')
    expect(alert.classList.contains('alert-box')).toBe(true)
    expect(within(alert).getByText(ptBR.map.panelRejectionHint)).toBeTruthy()
    expect(typeButtons(panel)).toEqual([])
    expect(within(panel).queryByRole('heading', { name: ptBR.sites.recordHeading })).toBeNull()

    fireEvent.click(within(alert).getByRole('button', { name: ptBR.retry }))
    expect(local.retry).toHaveBeenCalledExactlyOnceWith(seq)
    fireEvent.click(within(alert).getByRole('button', { name: ptBR.projects.discard }))
    expect(local.discard).not.toHaveBeenCalled()
    fireEvent.click(within(alert).getByRole('button', { name: ptBR.projects.confirmDiscard }))
    expect(local.discard).toHaveBeenCalledExactlyOnceWith(seq)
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

  test('the latest events: three of five, newest first, no delete and no identify (AA4)', async () => {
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
    expect(within(panel).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
  })

  test('no event: "Nenhum registro"', async () => {
    const { panel } = await panelWith([])

    expect(recentRows(panel)).toEqual([])
    expect(within(panel).getByText(ptBR.sites.emptyHistory)).toBeTruthy()
  })
})

describe('New site with the crosshair (slice F5-1)', () => {
  const HERE: GeoReading = { latitude: -27.3, longitude: -49.3, accuracyM: 8 }
  const THERE: GeoReading = { latitude: -27.4, longitude: -49.4, accuracyM: 4 }
  /** The crosshair on a 390-wide, 780-high map, the header card's box 12 + 64: (76 + 780 - 22 - 281) / 2. */
  const X = 195
  const Y = 276.5

  // jsdom has no layout: the sizes MapScreen measures the crosshair from.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(780)
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(12)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** s-1 and s-2 stacked at one place, s-3 alone about 1 km away. */
  const SITES = [site('s-1', 'Isca 1'), site('s-2', 'Isca 2'), site('s-3', 'Isca 3', FAR_LONGITUDE)]

  async function shown(options: SetupOptions = {}) {
    const rendered = await setup((store) => project(store, SITES), null, null, options)
    await screen.findByRole('button', { name: 'Isca 3, Armada' })
    return rendered
  }

  /** The map with the mode open from the start (the + on Lista or Ajustes). */
  const aiming = () => shown({ newSite: 'Isca 4' })

  const lastProps = () => leafletMap.mock.calls.at(-1)?.[0]
  const newSitePanel = () => screen.queryByRole('region', { name: ptBR.sites.newSite })
  const nameInput = () => screen.getByLabelText<HTMLInputElement>(ptBR.sites.nameLabel)
  const save = () => fireEvent.click(screen.getByRole('button', { name: ptBR.sites.save }))
  const crosshair = () => document.querySelector<HTMLElement>('.map-aim')

  function tap(element: Element) {
    fireEvent.pointerDown(element)
    fireEvent.click(element)
  }

  test('the mode: the panel with "Isca N" and its title focused, the hint in the header card, the crosshair; the map items not interactive', async () => {
    await aiming()

    const panel = newSitePanel()
    expect(panel).not.toBeNull()
    expect(nameInput().value).toBe('Isca 4')
    // The title, not the name: on the iPhone the keyboard opens only when the user taps it.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: ptBR.sites.newSite }))
    expect(screen.getByText(ptBR.map.aimHint).getAttribute('role')).toBe('status')
    // The hint instead of the project line: no h1 in the mode (j10).
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(crosshair()?.style.left).toBe(`${X}px`)
    expect(crosshair()?.style.top).toBe(`${Y}px`)
    expect(crosshair()?.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelector('main')?.classList.contains('map-screen--aiming')).toBe(true)
    expect(lastProps()?.itemsInteractive).toBe(false)
  })

  test('an empty project: no "Nenhum ponto ainda…" while aiming', async () => {
    await setup((store) => project(store, []), null, null, { newSite: 'Isca 1' })

    expect(await screen.findByRole('region', { name: ptBR.sites.newSite })).toBeTruthy()
    expect(screen.queryByText(ptBR.map.empty)).toBeNull()
  })

  test('(j10) itemsInteractive false while open, true after the X; the header card back with the project line as the h1', async () => {
    const { openNewSite, onNewSiteClose } = await shown()
    expect(lastProps()?.itemsInteractive).toBe(true)
    expect(crosshair()).toBeNull()

    openNewSite('Isca 4')
    expect(lastProps()?.itemsInteractive).toBe(false)
    expect(crosshair()).not.toBeNull()
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()

    tap(screen.getByRole('button', { name: ptBR.map.panelClose }))

    expect(onNewSiteClose).toHaveBeenCalledOnce()
    expect(newSitePanel()).toBeNull()
    expect(crosshair()).toBeNull()
    expect(lastProps()?.itemsInteractive).toBe(true)
    expect(screen.getByRole('heading', { level: 1, name: 'Apiário da Serra · 3 iscas' })).toBeTruthy()
    expect(screen.queryByText(ptBR.map.aimHint)).toBeNull()
  })

  test('Escape inside the panel closes it', async () => {
    const { onNewSiteClose } = await aiming()

    fireEvent.keyDown(nameInput(), { key: 'Escape' })

    expect(onNewSiteClose).toHaveBeenCalledOnce()
    expect(newSitePanel()).toBeNull()
  })

  test('opening it closes a stack panel open before', async () => {
    const { openNewSite } = await shown()
    tap(screen.getByRole('button', { name: '2 iscas no mesmo ponto' }))
    expect(screen.getByRole('region', { name: '2 iscas no mesmo ponto' })).toBeTruthy()

    openNewSite('Isca 4')

    expect(screen.queryByRole('region', { name: '2 iscas no mesmo ponto' })).toBeNull()
    expect(lastProps()?.openStack).toBeNull()
    expect(newSitePanel()).not.toBeNull()
  })

  test('opening it closes the site panel (App clears the open site in the same update)', async () => {
    const { openNewSite } = await shown()
    tap(screen.getByRole('button', { name: 'Isca 3, Armada' }))
    expect(screen.getByRole('region', { name: 'Isca 3' })).toBeTruthy()

    openNewSite('Isca 4')

    expect(screen.queryByRole('region', { name: 'Isca 3' })).toBeNull()
    expect(lastProps()?.openSite).toBeNull()
  })

  test('a press or a tap on the map, a site or a stack closes nothing and opens nothing', async () => {
    const { onOpenSiteChange } = await aiming()

    tap(screen.getByTestId('map'))
    // The double's buttons still call onSelect: the screen's own guard holds.
    tap(screen.getByRole('button', { name: 'Isca 3, Armada' }))
    tap(screen.getByRole('button', { name: '2 iscas no mesmo ponto' }))

    expect(onOpenSiteChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Isca 3' })).toBeNull()
    expect(screen.queryByRole('region', { name: '2 iscas no mesmo ponto' })).toBeNull()
    expect(newSitePanel()).not.toBeNull()
  })

  describe('Salvar', () => {
    test("sends the point under the crosshair, the name as typed and no accuracy, even with a GPS reading; 'queued' closes the mode", async () => {
      const { geo, createBaitSite, onNewSiteClose } = await aiming()
      act(() => geo.emit(HERE))
      handle.pointAt.mockClear()

      fireEvent.change(nameInput(), { target: { value: '  Ipê grande ' } })
      save()

      expect(handle.pointAt).toHaveBeenCalledExactlyOnceWith(X, Y)
      expect(createBaitSite).toHaveBeenCalledExactlyOnceWith({
        projectId: P,
        name: '  Ipê grande ',
        latitude: AIMED.latitude,
        longitude: AIMED.longitude,
        locationAccuracyM: null,
        occurredAt: null,
      })
      await waitFor(() => expect(onNewSiteClose).toHaveBeenCalledOnce())
      expect(newSitePanel()).toBeNull()
      // The map stays where it is: no move after the save.
      expect(handle.placeAt).toHaveBeenCalledOnce()
      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test.each([
      ['denied', (geo: ReturnType<typeof createFakeGeolocation>) => act(() => geo.fail('denied'))],
      ['still searching', () => {}],
    ])('location %s: Salvar is enabled and saves', async (_name, position) => {
      const { geo, createBaitSite, onNewSiteClose } = await aiming()
      position(geo)

      const button = screen.getByRole<HTMLButtonElement>('button', { name: ptBR.sites.save })
      expect(button.disabled).toBe(false)
      save()

      expect(createBaitSite).toHaveBeenCalledOnce()
      expect(createBaitSite.mock.calls[0]?.[0]).toMatchObject({ latitude: AIMED.latitude, longitude: AIMED.longitude, locationAccuracyM: null })
      await waitFor(() => expect(onNewSiteClose).toHaveBeenCalledOnce())
    })
  })

  describe('where the crosshair starts', () => {
    test('opened with the position known: placeAt(position, 18, crosshair) at once', async () => {
      const { geo, openNewSite } = await shown()
      act(() => geo.emit(HERE))

      openNewSite('Isca 4')

      expect(handle.placeAt).toHaveBeenCalledExactlyOnceWith(HERE.latitude, HERE.longitude, 18, X, Y)
    })

    test('the position comes later: placeAt on the first reading only; no U5-b jump as well', async () => {
      const { geo } = await aiming()
      expect(handle.placeAt).not.toHaveBeenCalled()

      act(() => geo.emit(HERE))
      act(() => geo.emit(THERE))

      expect(handle.placeAt).toHaveBeenCalledExactlyOnceWith(HERE.latitude, HERE.longitude, 18, X, Y)
      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('a press on the map before the reading: no placeAt, then or later', async () => {
      const { geo } = await aiming()

      fireEvent.pointerDown(screen.getByTestId('map'))
      act(() => geo.emit(HERE))
      act(() => geo.emit(THERE))

      expect(handle.placeAt).not.toHaveBeenCalled()
    })

    test.each([
      ['a wheel', (element: HTMLElement) => fireEvent.wheel(element)],
      ['a key', (element: HTMLElement) => fireEvent.keyDown(element, { key: 'ArrowUp' })],
    ])('%s on the map before the reading: no placeAt', async (_name, use) => {
      const { geo } = await aiming()

      use(screen.getByTestId('map'))
      act(() => geo.emit(HERE))

      expect(handle.placeAt).not.toHaveBeenCalled()
    })

    test('presses on the panel, the header card and the buttons do not count', async () => {
      const { geo } = await aiming()

      fireEvent.pointerDown(nameInput())
      fireEvent.keyDown(nameInput(), { key: 'a' })
      fireEvent.pointerDown(screen.getByText(ptBR.map.aimHint))
      fireEvent.pointerDown(screen.getByRole('button', { name: ptBR.map.compass }))
      act(() => geo.emit(HERE))

      expect(handle.placeAt).toHaveBeenCalledExactlyOnceWith(HERE.latitude, HERE.longitude, 18, X, Y)
    })

    test('denied: the map stays where it was', async () => {
      const { geo } = await aiming()

      act(() => geo.fail('denied'))

      expect(handle.placeAt).not.toHaveBeenCalled()
      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('reopened after closing: the crosshair starts on the position again', async () => {
      const { geo, openNewSite } = await shown()
      act(() => geo.emit(HERE))
      openNewSite('Isca 4')
      tap(screen.getByRole('button', { name: ptBR.map.panelClose }))
      act(() => geo.emit(THERE))

      openNewSite('Isca 4')

      expect(handle.placeAt.mock.calls).toEqual([
        [HERE.latitude, HERE.longitude, 18, X, Y],
        [THERE.latitude, THERE.longitude, 18, X, Y],
      ])
    })
  })

  describe('the centre button while aiming', () => {
    test('located: placeAt on the position under the crosshair, not centerOn', async () => {
      const { geo } = await aiming()
      act(() => geo.emit(HERE))
      act(() => geo.emit(THERE))
      handle.placeAt.mockClear()
      handle.centerOn.mockClear()

      fireEvent.click(screen.getByRole('button', { name: ptBR.map.center }))

      expect(handle.placeAt).toHaveBeenCalledExactlyOnceWith(THERE.latitude, THERE.longitude, 18, X, Y)
      expect(handle.centerOn).not.toHaveBeenCalled()
    })

    test('denied: "Localização bloqueada…", and nothing moves', async () => {
      const { geo } = await aiming()
      act(() => geo.fail('denied'))

      fireEvent.click(screen.getByRole('button', { name: ptBR.map.center }))

      expect(screen.getByText(ptBR.map.locationBlocked)).toBeTruthy()
      expect(handle.placeAt).not.toHaveBeenCalled()
      expect(handle.centerOn).not.toHaveBeenCalled()
    })
  })

  test('a window resize measures the crosshair again', async () => {
    await aiming()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)

    act(() => {
      window.dispatchEvent(new Event('resize'))
    })

    expect(crosshair()?.style.left).toBe('200px')
  })
})

describe('motion (slice F5-4)', () => {
  /** A matchMedia where only "(prefers-reduced-motion: no-preference)" matches: motion allowed. */
  function allowMotion() {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media === '(prefers-reduced-motion: no-preference)',
      addEventListener() {},
      removeEventListener() {},
    }))
  }

  beforeEach(allowMotion)

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const FAR_LATITUDE = -27.11
  /**
   * s-1 and s-2 stacked at one place; s-3 and s-4 alone, each about 1 km apart; s-5 and s-6
   * stacked at another place.
   */
  const SITES = [
    site('s-1', 'Isca 1'),
    site('s-2', 'Isca 2'),
    site('s-3', 'Isca 3', FAR_LONGITUDE),
    { ...site('s-4', 'Isca 4', FAR_LONGITUDE), latitude: FAR_LATITUDE },
    { ...site('s-5', 'Isca 5', -49.12), latitude: FAR_LATITUDE },
    { ...site('s-6', 'Isca 6', -49.12), latitude: FAR_LATITUDE },
  ]

  async function shown(openSiteAtStart: string | null = null, options: SetupOptions = {}) {
    const rendered = await setup((store) => project(store, SITES), null, openSiteAtStart, options)
    await screen.findByText('Apiário da Serra · 6 iscas')
    return rendered
  }

  const marker = (name: string) => screen.getByRole('button', { name: `${name}, Armada` })
  const [firstStack, secondStack] = [0, 1].map(
    (index) => () => screen.getAllByRole('button', { name: '2 iscas no mesmo ponto' })[index] as HTMLElement,
  ) as [() => HTMLElement, () => HTMLElement]
  const panels = () => [...document.querySelectorAll<HTMLElement>('.site-panel, .stack-panel')]
  const closingPanels = () => [...document.querySelectorAll<HTMLElement>('.map-panel--closing')]
  const below = (panel: Element | undefined) => panel?.classList.contains('map-panel--below') ?? false

  function onlyPanel(): HTMLElement {
    const found = panels()
    if (found.length !== 1 || found[0] === undefined) throw new Error(`${found.length} panels`)
    return found[0]
  }

  function tap(element: Element) {
    fireEvent.pointerDown(element)
    fireEvent.click(element)
  }

  /** One frame of the fake clock: requestAnimationFrame is faked too, at 16 ms a frame. */
  const frame = () => act(() => vi.advanceTimersByTime(16))
  /** The panel's own slide down has ended. */
  const translateEnded = (element: Element, propertyName = 'translate') => fireEvent.transitionEnd(element, { propertyName })

  const siteClose = (panel: HTMLElement) => within(panel).getByRole('button', { name: ptBR.map.panelClose })
  const stackClose = (panel: HTMLElement) => within(panel).getByRole('button', { name: ptBR.map.stackClose })

  test.each([
    ['a site', () => tap(marker('Isca 3'))],
    ['a stack', () => tap(firstStack())],
  ])('(p1) LL1: tapping %s with no panel: mounted below, at rest after two frames', async (_name, open) => {
    await shown()
    vi.useFakeTimers()

    open()

    const panel = onlyPanel()
    expect(below(panel)).toBe(true)
    frame()
    expect(below(panel)).toBe(true)
    frame()
    expect(below(panel)).toBe(false)
    expect(onlyPanel()).toBe(panel)
  })

  test("(p2) LL2: the site panel's X: closed at once for App, the focus on the marker; the panel slides down, inert, until its own translate ends", async () => {
    const { onOpenSiteChange } = await shown()
    tap(marker('Isca 3'))
    const panel = onlyPanel()

    tap(siteClose(panel))

    expect(onOpenSiteChange).toHaveBeenLastCalledWith(null)
    expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith('s-3')
    expect(leafletMap.mock.calls.at(-1)?.[0].openSite).toBeNull()
    expect(onlyPanel()).toBe(panel)
    expect(panel.classList.contains('map-panel--closing')).toBe(true)
    expect(panel.hasAttribute('inert')).toBe(true)

    translateEnded(within(panel).getByRole('heading', { name: 'Isca 3' }))
    expect(onlyPanel()).toBe(panel)
    translateEnded(panel, 'opacity')
    expect(onlyPanel()).toBe(panel)
    translateEnded(panel)
    expect(panels()).toEqual([])
  })

  test("(p2) LL2: the stack panel's X: the same", async () => {
    await shown()
    tap(firstStack())
    const panel = onlyPanel()

    tap(stackClose(panel))

    expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith('stack:s-1,s-2')
    expect(leafletMap.mock.calls.at(-1)?.[0].openStack).toBeNull()
    expect(onlyPanel()).toBe(panel)
    expect(panel.classList.contains('map-panel--closing')).toBe(true)
    expect(panel.hasAttribute('inert')).toBe(true)

    translateEnded(within(panel).getByRole('heading', { name: '2 iscas no mesmo ponto' }))
    expect(onlyPanel()).toBe(panel)
    translateEnded(panel, 'opacity')
    expect(onlyPanel()).toBe(panel)
    translateEnded(panel)
    expect(panels()).toEqual([])
  })

  test('(p3) LL8: no transitionend: gone after 300 ms anyway', async () => {
    await shown()
    vi.useFakeTimers()
    tap(marker('Isca 3'))
    frame()
    frame()
    const panel = onlyPanel()

    tap(siteClose(panel))
    act(() => vi.advanceTimersByTime(299))
    expect(onlyPanel()).toBe(panel)

    act(() => vi.advanceTimersByTime(1))
    expect(panels()).toEqual([])
  })

  test('(p4) LL2: the same instance slides down: the full history still shown', async () => {
    await shown()
    tap(marker('Isca 3'))
    const panel = onlyPanel()
    tap(within(panel).getByRole('button', { name: ptBR.map.panelHistory }))

    fireEvent.pointerDown(screen.getByTestId('map'))

    const closing = onlyPanel()
    expect(closing.classList.contains('map-panel--closing')).toBe(true)
    expect(within(closing).getByRole('heading', { name: ptBR.sites.historyHeading })).toBeTruthy()
  })

  test.each([
    ['the same site tapped again', () => tap(marker('Isca 3'))],
    ['a press on the map', () => fireEvent.pointerDown(screen.getByTestId('map'))],
  ])('(p5) LL2: %s: the site panel slides down', async (_name, close) => {
    const { onOpenSiteChange } = await shown()
    tap(marker('Isca 3'))

    close()

    expect(onOpenSiteChange).toHaveBeenLastCalledWith(null)
    expect(closingPanels()).toEqual(panels())
    expect(within(onlyPanel()).getByRole('heading', { name: 'Isca 3' })).toBeTruthy()
  })

  test.each([
    ['the same stack tapped again', () => tap(firstStack())],
    ['a press on the map', () => fireEvent.pointerDown(screen.getByTestId('map'))],
  ])('(p5) LL2: %s: the stack panel slides down', async (_name, close) => {
    await shown()
    tap(firstStack())

    close()

    expect(leafletMap.mock.calls.at(-1)?.[0].openStack).toBeNull()
    expect(closingPanels()).toEqual(panels())
    expect(onlyPanel().classList.contains('stack-panel')).toBe(true)
  })

  test('(p5) LL2: a sync that removes the open site: its panel slides down, as it was', async () => {
    const { store, onOpenSiteChange } = await shown()
    tap(marker('Isca 3'))

    await act(async () => {
      await project(store, SITES.filter((candidate) => candidate.id !== 's-3'))
    })

    expect(await screen.findByText('Apiário da Serra · 5 iscas')).toBeTruthy()
    expect(onOpenSiteChange.mock.calls).toEqual([['s-3'], [null]])
    expect(closingPanels()).toEqual(panels())
    expect(within(onlyPanel()).getByRole('heading', { name: 'Isca 3' })).toBeTruthy()
  })

  test('(p5) LL2: a sync that leaves the open stack with one site: it slides down with its two rows', async () => {
    const { store } = await shown()
    tap(firstStack())

    await act(async () => {
      await project(store, SITES.filter((candidate) => candidate.id !== 's-2'))
    })

    expect(await screen.findByText('Apiário da Serra · 5 iscas')).toBeTruthy()
    expect(closingPanels()).toEqual(panels())
    expect([...onlyPanel().querySelectorAll('.site-row__name')].map((name) => name.textContent)).toEqual(['Isca 1', 'Isca 2'])
  })

  test.each([
    ['another site', () => tap(marker('Isca 3')), () => tap(marker('Isca 4')), 'Isca 4'],
    ['another stack', () => tap(firstStack()), () => tap(secondStack()), '2 iscas no mesmo ponto'],
    [
      "a stack's row",
      () => tap(firstStack()),
      () => tap(screen.getByRole('button', { name: 'Isca 2 Armada · desde 03/11' })),
      'Isca 2',
    ],
    ['a site, then a stack', () => tap(marker('Isca 3')), () => tap(firstStack()), '2 iscas no mesmo ponto'],
  ])('(p6) LL3: switching to %s: the new panel at rest at once, the old one gone', async (_name, open, switchTo, title) => {
    await shown()
    vi.useFakeTimers()
    open()
    frame()
    frame()

    switchTo()

    const panel = onlyPanel()
    expect(within(panel).getByRole('heading', { name: title })).toBeTruthy()
    expect(below(panel)).toBe(false)
    expect(closingPanels()).toEqual([])
  })

  test('(p7) LL4: another site tapped while one slides down: the old one gone at once, the new one rising', async () => {
    await shown()
    tap(marker('Isca 3'))
    tap(siteClose(onlyPanel()))
    expect(closingPanels()).toHaveLength(1)

    tap(marker('Isca 4'))

    const panel = onlyPanel()
    expect(within(panel).getByRole('heading', { name: 'Isca 4' })).toBeTruthy()
    expect(below(panel)).toBe(true)
    expect(closingPanels()).toEqual([])
  })

  test('(p7) LL4: a site tapped while a stack slides down: the stack gone at once, the site rising', async () => {
    await shown()
    tap(firstStack())
    tap(stackClose(onlyPanel()))
    expect(closingPanels()).toHaveLength(1)

    tap(marker('Isca 3'))

    const panel = onlyPanel()
    expect(within(panel).getByRole('heading', { name: 'Isca 3' })).toBeTruthy()
    expect(below(panel)).toBe(true)
    expect(closingPanels()).toEqual([])
  })

  test('(p7) LL4: the same site tapped again while its panel slides down in the history: one new panel, compact, rising', async () => {
    await shown()
    tap(marker('Isca 3'))
    tap(within(onlyPanel()).getByRole('button', { name: ptBR.map.panelHistory }))
    fireEvent.pointerDown(screen.getByTestId('map'))
    const leavingPanel = onlyPanel()
    expect(leavingPanel.classList.contains('map-panel--closing')).toBe(true)

    tap(marker('Isca 3'))

    const panel = onlyPanel()
    expect(panel).not.toBe(leavingPanel)
    expect(panel.classList.contains('site-panel--history')).toBe(false)
    expect(within(panel).queryByRole('heading', { name: ptBR.sites.historyHeading })).toBeNull()
    expect(within(panel).getByRole('button', { name: ptBR.map.panelHistory })).toBeTruthy()
    expect(below(panel)).toBe(true)
    expect(panel.classList.contains('map-panel--closing')).toBe(false)
  })

  test.each([
    ['the site panel', () => tap(marker('Isca 3'))],
    ['the stack panel', () => tap(firstStack())],
  ])('(p8) LL5: the New site mode opening with %s open: no panel, none sliding down', async (_name, open) => {
    const { openNewSite } = await shown()
    open()

    openNewSite('Isca 7')

    expect(panels()).toEqual([])
    expect(closingPanels()).toEqual([])
    expect(screen.getByRole('region', { name: ptBR.sites.newSite })).toBeTruthy()
  })

  test('(p8) LL5: a panel sliding down when the New site mode opens: gone at once', async () => {
    const { openNewSite } = await shown()
    tap(marker('Isca 3'))
    tap(siteClose(onlyPanel()))
    expect(closingPanels()).toHaveLength(1)

    openNewSite('Isca 7')

    expect(panels()).toEqual([])
  })

  test.each([
    ['from the Lista', true],
    ['not from the Lista', false],
  ])('(p9) LL1: mounted with a site already open (%s): at rest, no slide', async (_name, fromList) => {
    await shown('s-3', { fromList })
    vi.useFakeTimers()

    expect(below(onlyPanel())).toBe(false)
    frame()
    frame()
    expect(below(onlyPanel())).toBe(false)
  })

  describe('(p10) LL7: the map is told what the panel covers by layout, not by its box', () => {
    // The header card's box 12 + 64, a 780-high map; every box 400 px lower than its layout
    // for a panel (the slide), as the crosshair's tests stub the layout.
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(780)
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(12)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64)
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const top = this.matches('.site-panel, .stack-panel') ? 412 : this.matches('.map-header') ? 12 : 0
        const height = this.matches('.map-header') ? 64 : this.matches('main') ? 780 : 300
        return DOMRect.fromRect({ x: 0, y: top, width: 390, height })
      })
    })

    const LAYOUT = { top: 76, bottom: 768 }

    test('a site', async () => {
      await shown()

      tap(marker('Isca 3'))

      expect(handle.reveal).toHaveBeenCalledExactlyOnceWith('s-3', LAYOUT)
    })

    test('a stack', async () => {
      await shown()

      tap(firstStack())

      expect(handle.reveal).toHaveBeenCalledExactlyOnceWith('stack:s-1,s-2', LAYOUT)
    })

    test('a site from the Lista', async () => {
      await shown('s-3', { fromList: true })

      expect(handle.bringIntoView).toHaveBeenCalledExactlyOnceWith('s-3', LAYOUT, 18)
    })
  })

  test('(p11) no matchMedia (jsdom): the X removes the panel at once, and no modifier is ever set', async () => {
    vi.unstubAllGlobals()
    expect(typeof window.matchMedia).toBe('undefined')
    await shown()
    vi.useFakeTimers()

    tap(marker('Isca 3'))
    const panel = onlyPanel()
    expect(below(panel)).toBe(false)
    frame()
    frame()
    expect(below(panel)).toBe(false)

    tap(siteClose(panel))

    expect(panels()).toEqual([])
    expect(panel.classList.contains('map-panel--closing')).toBe(false)
    expect(panel.hasAttribute('inert')).toBe(false)
  })
})
