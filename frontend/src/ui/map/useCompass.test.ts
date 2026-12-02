import { act, renderHook } from '@testing-library/react'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { HeadingPermission } from '../../core/ports'
import { createFakeHeading } from '../fakeHeading'
import { createCompassPermission } from './compassPermission'
import { useCompass, type CompassNotice } from './useCompass'

// Fake timers fake requestAnimationFrame too (jsdom has it): advanceTimersToNextFrame runs the
// next frame. The declination is fixed at -16°, so a magnetic 244° is a true 228°.

const DECLINATION = -16
const BLUMENAU = { latitude: -26.92, longitude: -49.07 }

let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  visibility = 'visible'
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setVisibility(next: DocumentVisibilityState) {
  visibility = next
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

/** A matchMedia whose "(orientation: landscape)" the test turns with turn(). */
function stubOrientation(startLandscape: boolean) {
  let landscape = startLandscape
  const listeners = new Set<() => void>()
  const query = {
    get matches() {
      return landscape
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }
  const matchMedia = vi.fn((_media: string) => query)
  vi.stubGlobal('matchMedia', matchMedia)
  return {
    matchMedia,
    turn(next: 'landscape' | 'portrait') {
      landscape = next === 'landscape'
      act(() => {
        for (const listener of [...listeners]) listener()
      })
    },
  }
}

type PermissionStart = 'unknown' | 'granted' | 'denied'

/**
 * The run's permission (one per run, slice F5-1), already answered when asked: the real module
 * over the same fake port, its enable() calls cleared so a test counts only its own.
 */
async function permissionFor(fake: ReturnType<typeof createFakeHeading>, start: PermissionStart) {
  const permission = createCompassPermission(fake.port)
  if (start !== 'unknown') {
    const pending = permission.request()
    fake.answer(start)
    await pending
    fake.enable.mockClear()
  }
  return permission
}

interface SetupOptions {
  permission?: PermissionStart
  tapped?: boolean
  /** A request is already in flight when the hook mounts, as when App's go asked in the tap. */
  askedBefore?: boolean
  /** Mounted inside StrictMode: effects run, are cleaned up and run again. */
  strict?: boolean
}

/**
 * The hook over a fake port. `on` and `tapped` live in App; here states the hook's onChange and
 * onTapped drive, as App's do. The permission is 'granted' unless told otherwise.
 */
async function setup(
  initialOn = false,
  { permission: start = 'granted', tapped: initialTapped = false, askedBefore = false, strict = false }: SetupOptions = {},
) {
  const fake = createFakeHeading()
  const permission = await permissionFor(fake, start)
  if (askedBefore) void permission.request()
  const onChange = vi.fn<(on: boolean) => void>()
  const onTapped = vi.fn<() => void>()
  const onNotice = vi.fn<(notice: CompassNotice) => void>()
  const declinationAt = vi.fn<(latitude: number, longitude: number) => number>(() => DECLINATION)
  let middle: { latitude: number; longitude: number } | null = BLUMENAU
  const center = vi.fn(() => middle)
  const hook = renderHook(() => {
    const [on, setOn] = useState(initialOn)
    const [tapped, setTapped] = useState(initialTapped)
    const compass = useCompass({
      heading: fake.port,
      permission,
      on,
      onChange: (next) => {
        onChange(next)
        setOn(next)
      },
      tapped,
      onTapped: () => {
        onTapped()
        setTapped(true)
      },
      onNotice,
      declinationAt,
      center,
    })
    return { ...compass, on }
  }, strict ? { wrapper: StrictMode } : undefined)
  /** Every true heading the current source delivers to a subscriber, from now on. */
  function deliveries(): number[] {
    const got: number[] = []
    const source = hook.result.current.source
    if (source === null) throw new Error('no source')
    source.subscribe((deg) => got.push(deg))
    return got
  }
  return {
    fake,
    permission,
    onChange,
    onTapped,
    onNotice,
    declinationAt,
    center,
    moveCenter(next: { latitude: number; longitude: number } | null) {
      middle = next
    },
    deliveries,
    ...hook,
  }
}

/**
 * On and 'unknown', with the request of the map opening (Z6 of slice F5-1b) answered
 * 'needsGesture', as Safari outside a gesture, and enable() cleared: a test of the taps counts
 * only its own.
 */
async function setupNotAsked(options: { tapped?: boolean } = {}) {
  const rendered = await setup(true, { ...options, permission: 'unknown' })
  expect(rendered.fake.enable).toHaveBeenCalledOnce()
  await answer(rendered.fake, 'needsGesture')
  rendered.fake.enable.mockClear()
  return rendered
}

async function answer(fake: ReturnType<typeof createFakeHeading>, permission: HeadingPermission) {
  await act(async () => {
    fake.answer(permission)
  })
}

/** Emits and runs the frame: the first delivery publishes the source. */
function emitAndFrame(fake: ReturnType<typeof createFakeHeading>, magneticDeg: number) {
  act(() => {
    fake.emit(magneticDeg)
    vi.advanceTimersToNextFrame()
  })
}

/** On and listening, with one heading (244 magnetic, 228 true) already delivered. */
async function delivering(options: { tapped?: boolean } = {}) {
  const rendered = await setup(true, options)
  emitAndFrame(rendered.fake, 244)
  return rendered
}

describe('the compass button: toggle()', () => {
  test('enable() is called synchronously inside toggle(), and onTapped first', async () => {
    const { fake, result, onTapped } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())

    expect(fake.enable).toHaveBeenCalledOnce()
    expect(onTapped).toHaveBeenCalledOnce()
    expect(onTapped.mock.invocationCallOrder[0]).toBeLessThan(fake.enable.mock.invocationCallOrder[0] ?? 0)
  })

  test("granted: onChange(true), then a watch, no notice", async () => {
    const { fake, result, onChange, onNotice } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    expect(fake.watch).not.toHaveBeenCalled()
    await answer(fake, 'granted')

    expect(onChange).toHaveBeenCalledExactlyOnceWith(true)
    expect(fake.activeCount()).toBe(1)
    expect(onNotice).not.toHaveBeenCalled()
  })

  test.each([
    ['denied', 'compassDenied'],
    ['unsupported', 'compassMissing'],
  ] as const)('%s: stays off, notice %s', async (permission, notice) => {
    const { fake, result, onChange, onNotice } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    await answer(fake, permission)

    expect(onChange).not.toHaveBeenCalled()
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(notice)
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test("needsGesture: nothing; the next toggle asks again", async () => {
    const { fake, result, onChange, onNotice, permission } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    await answer(fake, 'needsGesture')

    expect(onChange).not.toHaveBeenCalled()
    expect(onNotice).not.toHaveBeenCalled()
    expect(permission.getSnapshot()).toBe('unknown')
    act(() => result.current.toggle())
    expect(fake.enable).toHaveBeenCalledTimes(2)
  })

  test('a second toggle while enable() is pending does nothing', async () => {
    const { fake, result, onChange } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    act(() => result.current.toggle())
    expect(fake.enable).toHaveBeenCalledOnce()

    await answer(fake, 'granted')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true)
  })

  test('an answer after unmount does nothing', async () => {
    const { fake, result, onChange, onNotice, unmount } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    unmount()
    await answer(fake, 'granted')

    expect(onChange).not.toHaveBeenCalled()
    expect(onNotice).not.toHaveBeenCalled()
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test('enable() again on every off → on', async () => {
    const { fake, result } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    await answer(fake, 'granted')
    act(() => result.current.toggle())
    act(() => result.current.toggle())

    expect(fake.enable).toHaveBeenCalledTimes(2)
  })

  test('on → off while the permission is still unknown: just off, no enable()', async () => {
    const { fake, result, onChange, onTapped } = await setupNotAsked()

    act(() => result.current.toggle())

    expect(onTapped).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(fake.enable).not.toHaveBeenCalled()
  })
})

describe('on at mount (decision Z2 of slice F5-1)', () => {
  test("with 'granted': listens without enable()", async () => {
    const { fake } = await setup(true)

    expect(fake.enable).not.toHaveBeenCalled()
    expect(fake.activeCount()).toBe(1)
  })

  test("with 'unknown': enable() once with no tap (Z6 of slice F5-1b), no watch until an answer", async () => {
    const { fake } = await setup(true, { permission: 'unknown' })

    expect(fake.enable).toHaveBeenCalledOnce()
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test("with 'denied': no watch", async () => {
    const { fake } = await setup(true, { permission: 'denied' })

    expect(fake.watch).not.toHaveBeenCalled()
  })
})

describe('a tap on the map: askOnTap() (decision Z3 of slice F5-1)', () => {
  test('on and unknown: enable() inside the call', async () => {
    const { fake, result } = await setupNotAsked()

    result.current.askOnTap()

    expect(fake.enable).toHaveBeenCalledOnce()
  })

  test("granted: listens, with no notice and no onChange", async () => {
    const { fake, result, onChange, onNotice } = await setupNotAsked()

    act(() => result.current.askOnTap())
    await answer(fake, 'granted')

    expect(fake.activeCount()).toBe(1)
    expect(onNotice).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  test.each(['denied', 'unsupported'] as const)('%s: onChange(false), no notice', async (permission) => {
    const { fake, result, onChange, onNotice } = await setupNotAsked()

    act(() => result.current.askOnTap())
    await answer(fake, permission)

    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(onNotice).not.toHaveBeenCalled()
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test('needsGesture: nothing; the next askOnTap() asks again', async () => {
    const { fake, result, onChange, onNotice } = await setupNotAsked()

    act(() => result.current.askOnTap())
    await answer(fake, 'needsGesture')
    expect(onChange).not.toHaveBeenCalled()
    expect(onNotice).not.toHaveBeenCalled()
    expect(fake.watch).not.toHaveBeenCalled()

    act(() => result.current.askOnTap())
    expect(fake.enable).toHaveBeenCalledTimes(2)
  })

  test('off: nothing', async () => {
    const { fake, result } = await setup(false, { permission: 'unknown' })

    result.current.askOnTap()

    expect(fake.enable).not.toHaveBeenCalled()
  })

  test.each(['granted', 'denied'] as const)("after a real answer (%s), still on: no enable()", async (permission) => {
    const { fake, result } = await setup(true, { permission })

    act(() => result.current.askOnTap())
    act(() => result.current.askOnTap())

    expect(fake.enable).not.toHaveBeenCalled()
  })

  test('the denial lands after unmount: still onChange(false) (on/off is App\'s)', async () => {
    const { fake, result, onChange, unmount } = await setupNotAsked()

    act(() => result.current.askOnTap())
    unmount()
    await answer(fake, 'denied')

    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
  })
})

describe('the map opening asks (decision Z6 of slice F5-1b)', () => {
  test("on and 'unknown': enable() once at mount, with no tap; granted: listens, no notice, no onChange", async () => {
    const { fake, onChange, onNotice } = await setup(true, { permission: 'unknown' })
    expect(fake.enable).toHaveBeenCalledOnce()

    await answer(fake, 'granted')

    expect(fake.activeCount()).toBe(1)
    expect(onNotice).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  test.each(['denied', 'unsupported'] as const)('%s: onChange(false), no notice, no watch', async (permission) => {
    const { fake, onChange, onNotice, result } = await setup(true, { permission: 'unknown' })

    await answer(fake, permission)

    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(result.current.on).toBe(false)
    expect(onNotice).not.toHaveBeenCalled()
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test("needsGesture: nothing changes; a later askOnTap() calls enable() again", async () => {
    const { fake, onChange, onNotice, permission, result } = await setup(true, { permission: 'unknown' })

    await answer(fake, 'needsGesture')
    expect(onChange).not.toHaveBeenCalled()
    expect(onNotice).not.toHaveBeenCalled()
    expect(fake.watch).not.toHaveBeenCalled()
    expect(permission.getSnapshot()).toBe('unknown')
    expect(result.current.on).toBe(true)

    act(() => result.current.askOnTap())
    expect(fake.enable).toHaveBeenCalledTimes(2)
  })

  test("off at mount: no enable()", async () => {
    const { fake } = await setup(false, { permission: 'unknown' })

    expect(fake.enable).not.toHaveBeenCalled()
  })

  test.each(['granted', 'denied'] as const)("'%s' at mount: no enable()", async (permission) => {
    const { fake } = await setup(true, { permission })

    expect(fake.enable).not.toHaveBeenCalled()
  })

  test("a request already in flight at mount (App's go asked in the tap): no second enable(), and its answer is its caller's", async () => {
    const { fake, onChange } = await setup(true, { permission: 'unknown', askedBefore: true })

    expect(fake.enable).toHaveBeenCalledOnce()
    await answer(fake, 'denied')
    // go turns it off in App; the hook, which got null, does nothing.
    expect(onChange).not.toHaveBeenCalled()
  })

  test('mounted in StrictMode: one enable(); granted: one watch', async () => {
    const { fake } = await setup(true, { permission: 'unknown', strict: true })

    expect(fake.enable).toHaveBeenCalledOnce()
    await answer(fake, 'granted')
    expect(fake.activeCount()).toBe(1)
  })
})

describe('delivering the heading', () => {
  test('no source before the first delivery', async () => {
    const { fake, result } = await setup(true)

    act(() => fake.emit(244))

    expect(result.current.source).toBeNull()
  })

  test('244 magnetic: the source delivers 228 after a frame', async () => {
    const { fake, result } = await setup(true)

    act(() => fake.emit(244))
    expect(result.current.source).toBeNull()
    act(() => vi.advanceTimersToNextFrame())

    expect(result.current.source?.current()).toBeCloseTo(228, 9)
  })

  test('two emits in one frame: one delivery, the last', async () => {
    const { fake, deliveries } = await delivering()
    const got = deliveries()

    act(() => {
      fake.emit(100)
      fake.emit(120)
      vi.advanceTimersToNextFrame()
    })

    expect(got).toEqual([104])
  })

  test('a move under 1° is not delivered; 1° or more from the last delivered is', async () => {
    const { fake, deliveries, result } = await delivering()
    const got = deliveries()

    // 228.6 true: 0.6° from 228.
    emitAndFrame(fake, 244.6)
    expect(got).toEqual([])
    expect(result.current.source?.current()).toBeCloseTo(228, 9)

    // 229.5 true: 1.5° from 228, the last delivered.
    emitAndFrame(fake, 245.5)
    expect(got).toHaveLength(1)
    expect(got[0]).toBeCloseTo(229.5, 9)
  })

  test('the threshold goes the short way round 0°', async () => {
    const { fake, deliveries } = await setup(true)
    emitAndFrame(fake, 16) // 0 true
    const got = deliveries()

    emitAndFrame(fake, 15.5) // 359.5 true: 0.5° away
    expect(got).toEqual([])
    emitAndFrame(fake, 14.5) // 358.5 true: 1.5° away
    expect(got).toEqual([358.5])
  })

  test('declinationAt gets the centre at the moment listening starts', async () => {
    const { fake, declinationAt, moveCenter, result } = await setup(false, { permission: 'unknown' })
    moveCenter({ latitude: -20, longitude: -40 })

    act(() => result.current.toggle())
    // Moved again while the answer is pending: the centre counts when listening starts.
    moveCenter({ latitude: -21, longitude: -41 })
    await answer(fake, 'granted')

    expect(declinationAt).toHaveBeenCalledExactlyOnceWith(-21, -41)
  })

  test('a new listening period computes the declination again, at the new centre', async () => {
    const { declinationAt, moveCenter } = await setup(true)
    expect(declinationAt).toHaveBeenCalledExactlyOnceWith(BLUMENAU.latitude, BLUMENAU.longitude)
    moveCenter({ latitude: -3, longitude: -60 })

    setVisibility('hidden')
    setVisibility('visible')

    expect(declinationAt.mock.calls).toEqual([
      [BLUMENAU.latitude, BLUMENAU.longitude],
      [-3, -60],
    ])
  })

  test('no centre yet: does not listen (never with a declination of 0)', async () => {
    const fake = createFakeHeading()
    const permission = await permissionFor(fake, 'granted')
    const declinationAt = vi.fn(() => DECLINATION)
    renderHook(() =>
      useCompass({
        heading: fake.port,
        permission,
        on: true,
        onChange: () => {},
        tapped: false,
        onTapped: () => {},
        onNotice: () => {},
        declinationAt,
        center: () => null,
      }),
    )

    expect(fake.watch).not.toHaveBeenCalled()
    expect(declinationAt).not.toHaveBeenCalled()
  })
})

describe('no compass (3 s)', () => {
  test('3 s without a heading, after a tap on the button in this run: compassMissing and off', async () => {
    const { fake, onChange, onNotice, result } = await setup(true, { tapped: true })

    act(() => vi.advanceTimersByTime(2999))
    expect(onNotice).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))

    expect(onNotice).toHaveBeenCalledExactlyOnceWith('compassMissing')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(result.current.on).toBe(false)
    expect(fake.activeCount()).toBe(0)
  })

  test('3 s without a heading, the button never tapped (decision Z5): off, with no notice', async () => {
    const { fake, onChange, onNotice, result } = await setup(true)

    act(() => vi.advanceTimersByTime(3000))

    expect(onNotice).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(result.current.on).toBe(false)
    expect(fake.activeCount()).toBe(0)
  })

  test('a heading before 3 s cancels it', async () => {
    const { fake, onNotice, onChange } = await setup(true, { tapped: true })

    act(() => vi.advanceTimersByTime(2000))
    act(() => fake.emit(244))
    act(() => vi.advanceTimersByTime(5000))

    expect(onNotice).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    expect(fake.activeCount()).toBe(1)
  })
})

describe('page visibility', () => {
  test('hidden: stops, the source goes, no timer runs out', async () => {
    const { fake, result, onNotice } = await delivering({ tapped: true })

    setVisibility('hidden')

    expect(fake.activeCount()).toBe(0)
    expect(result.current.source).toBeNull()
    act(() => vi.advanceTimersByTime(10_000))
    expect(onNotice).not.toHaveBeenCalled()
    expect(result.current.on).toBe(true)
  })

  test('hidden at mount: listens only when visible', async () => {
    visibility = 'hidden'
    const { fake } = await setup(true)
    expect(fake.watch).not.toHaveBeenCalled()

    setVisibility('visible')

    expect(fake.activeCount()).toBe(1)
  })

  test('visible again: listens again, with a new source and a new 3 s', async () => {
    const { fake, result, onNotice } = await delivering({ tapped: true })
    const first = result.current.source
    setVisibility('hidden')

    setVisibility('visible')

    expect(fake.watch).toHaveBeenCalledTimes(2)
    expect(fake.activeCount()).toBe(1)
    emitAndFrame(fake, 244)
    expect(result.current.source).not.toBeNull()
    expect(result.current.source).not.toBe(first)

    setVisibility('hidden')
    setVisibility('visible')
    act(() => vi.advanceTimersByTime(3000))
    expect(onNotice).toHaveBeenCalledExactlyOnceWith('compassMissing')
  })
})

describe('only in portrait', () => {
  test('to landscape while on, the button tapped in this run: stops, source null, compassLandscape; back to portrait: listens again', async () => {
    const orientation = stubOrientation(false)
    const { fake, result, onNotice, onChange } = await delivering({ tapped: true })
    expect(result.current.landscape).toBe(false)

    orientation.turn('landscape')

    expect(orientation.matchMedia).toHaveBeenCalledWith('(orientation: landscape)')
    expect(result.current.landscape).toBe(true)
    expect(fake.activeCount()).toBe(0)
    expect(result.current.source).toBeNull()
    expect(onNotice).toHaveBeenCalledExactlyOnceWith('compassLandscape')
    // No 3 s timer in landscape.
    act(() => vi.advanceTimersByTime(10_000))
    expect(onNotice).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()

    orientation.turn('portrait')

    expect(result.current.landscape).toBe(false)
    expect(fake.activeCount()).toBe(1)
    expect(fake.enable).not.toHaveBeenCalled()
  })

  test('to landscape while on, the button never tapped (decision Z5): stops, no notice', async () => {
    const orientation = stubOrientation(false)
    const { fake, result, onNotice } = await delivering()

    orientation.turn('landscape')

    expect(result.current.landscape).toBe(true)
    expect(fake.activeCount()).toBe(0)
    expect(onNotice).not.toHaveBeenCalled()
  })

  test('turned on in landscape: compassLandscape after granted (the tap counts), no listening', async () => {
    stubOrientation(true)
    const { fake, result, onNotice } = await setup(false, { permission: 'unknown' })

    act(() => result.current.toggle())
    expect(onNotice).not.toHaveBeenCalled()
    await answer(fake, 'granted')

    expect(onNotice).toHaveBeenCalledExactlyOnceWith('compassLandscape')
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test.each([
    [true, ['compassLandscape']],
    [false, []],
  ])('opened in landscape with the compass on, tapped %s: notices %j, no listening', async (tapped, notices) => {
    stubOrientation(true)
    const { fake, onNotice } = await setup(true, { tapped })

    expect(onNotice.mock.calls.map((call) => call[0])).toEqual(notices)
    expect(fake.watch).not.toHaveBeenCalled()
  })

  test('landscape while off: nothing', async () => {
    const orientation = stubOrientation(false)
    const { onNotice } = await setup(false, { tapped: true })

    orientation.turn('landscape')

    expect(onNotice).not.toHaveBeenCalled()
  })

  test('a tap in landscape turns it off', async () => {
    stubOrientation(true)
    const { fake, result, onChange } = await setup(true)

    act(() => result.current.toggle())

    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(fake.enable).not.toHaveBeenCalled()
  })
})

describe('turning it off and unmount', () => {
  test('toggle while on: stops, onChange(false), no enable()', async () => {
    const { fake, result, onChange } = await delivering()

    act(() => result.current.toggle())

    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(fake.enable).not.toHaveBeenCalled()
    expect(fake.activeCount()).toBe(0)
    expect(result.current.source).toBeNull()
  })

  test('nothing listens after unmount, and the pending frame is cancelled', async () => {
    const { fake, unmount, deliveries } = await delivering()
    const got = deliveries()
    act(() => fake.emit(100))

    unmount()
    vi.advanceTimersToNextFrame()

    expect(fake.activeCount()).toBe(0)
    expect(got).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})
