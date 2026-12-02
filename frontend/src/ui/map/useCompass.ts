import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { headingDelta, trueHeading } from '../../core/heading'
import type { HeadingPort } from '../../core/ports'
import type { CompassPermission } from './compassPermission'

// The compass of the map (decisions W4 to W11 of slice F4-5, Z2 to Z5 of slice F5-1). On/off
// belongs to App (memory only, like the saved map view), and starts on (Z2). This hook asks
// for the permission once when the map opens, with no tap (Z6 of slice F5-1b): iOS may refuse
// a request outside a gesture, so the taps stay as the fallback, the compass button's or the
// first ones on the map (Z3). It listens only while on, the permission is granted, the map is
// mounted, the page is visible and the screen is in portrait. Its notices come only after a
// tap on the compass button in this run (Z5): turning on by itself is silent.
//
// The heading never goes through React state: deviceorientation fires tens of times a second.
// It goes to subscribers (the cone), at most once per animation frame and only when it moved
// by 1° or more. Like the position, it is never stored or logged.

/** No heading this long after listening starts: this device has no compass (W7). */
const NO_HEADING_MS = 3000
/** A smaller move is not delivered: the cone would only shiver. */
const MIN_DELIVERED_MOVE_DEG = 1

export type CompassNotice = 'compassDenied' | 'compassMissing' | 'compassLandscape'

/** True headings for the cone, one object per listening period. */
export interface HeadingSource {
  /** The listener gets every delivered true heading. Returns an unsubscribe function. */
  subscribe(listener: (trueDeg: number) => void): () => void
  /** The last delivered true heading: a late subscriber starts right. */
  current(): number | null
}

export interface CompassOptions {
  heading: HeadingPort
  /** One per run of the app, created by App (Z3). */
  permission: CompassPermission
  /** Kept by App, so it outlives this screen within a run. */
  on: boolean
  onChange(on: boolean): void
  /** The compass button was tapped in this run (Z5): kept by App, memory only. */
  tapped: boolean
  /** Called on every tap of the compass button, before anything else. */
  onTapped(): void
  onNotice(notice: CompassNotice): void
  /** Magnetic declination at a point, for now. */
  declinationAt(latitude: number, longitude: number): number
  /** The map's centre; null before the map exists. */
  center(): { latitude: number; longitude: number } | null
}

export interface Compass {
  /** The compass button. */
  toggle(): void
  /**
   * A tap on the map (Z3 (ii)): asks for the permission while on and still unknown. A refusal
   * turns the compass off with no notice; "outside a gesture" leaves it for the next tap.
   */
  askOnTap(): void
  /** The screen is in landscape: no listening, the rose fades (W11). */
  landscape: boolean
  /** Non-null only while on, listening, in portrait, and after the first delivery. */
  source: HeadingSource | null
}

const LANDSCAPE_QUERY = '(orientation: landscape)'

/** What asking reads, always this render's values: the hook's `latest` ref. */
interface AskingRef {
  readonly current: {
    readonly on: boolean
    readonly permission: CompassPermission
    readonly onChange: (on: boolean) => void
  }
}

/**
 * The one way this hook asks without the compass button: a tap on the map (Z3 (ii)) or the map
 * opening (Z6). Only while on and the permission is still unknown. A refusal turns the compass
 * off with no notice (Z5: the user did not tap the compass); "outside a gesture" leaves it for
 * the next tap; null from request(): one is in flight (the tap that opened the map, or the
 * other mount of StrictMode), and its own caller handles the answer.
 */
function askIfUnknown(latest: AskingRef) {
  const { on, permission } = latest.current
  if (!on || permission.getSnapshot() !== 'unknown') return
  const answer = permission.request()
  if (answer === null) return
  void answer.then((result) => {
    // Not only while mounted: on/off is App's, and "Não permitir" turns it off for the run
    // even if the map closed meanwhile.
    if (result === 'denied' || result === 'unsupported') latest.current.onChange(false)
  })
}

/** null where there is no matchMedia (jsdom): portrait. */
function landscapeQuery(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(LANDSCAPE_QUERY) : null
}

export function useCompass({
  heading,
  permission,
  on,
  onChange,
  tapped,
  onTapped,
  onNotice,
  declinationAt,
  center,
}: CompassOptions): Compass {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [landscape, setLandscape] = useState(() => landscapeQuery()?.matches ?? false)
  const [source, setSource] = useState<HeadingSource | null>(null)
  const allowed = useSyncExternalStore(permission.subscribe, permission.getSnapshot) === 'granted'
  const mounted = useRef(true)
  // The latest callbacks, for code that runs later (the timer, an answer, a listening start).
  // Updated in the first effect, so the effects below always read this render's values.
  const latest = useRef({ on, permission, onChange, onNotice, declinationAt, center, tapped })

  useEffect(() => {
    latest.current = { on, permission, onChange, onNotice, declinationAt, center, tapped }
  })

  // Z6: the map opening asks once, with no tap; on the device where the first version of the
  // app did this, iOS showed the prompt. Only on mount, not on every render: a remount asks
  // again only while the permission is still unknown.
  useEffect(() => {
    askIfUnknown(latest)
  }, [])

  useEffect(() => {
    mounted.current = true
    const onVisibilityChange = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibilityChange)
    const query = landscapeQuery()
    const onOrientationChange = () => setLandscape(query?.matches ?? false)
    query?.addEventListener('change', onOrientationChange)
    return () => {
      mounted.current = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
      query?.removeEventListener('change', onOrientationChange)
    }
  }, [])

  // Turned to landscape while on, turned on in landscape, or opened in landscape while on.
  // Only after a tap on the button (Z5): the rose still fades and the cone still goes.
  useEffect(() => {
    if (on && landscape && latest.current.tapped) latest.current.onNotice('compassLandscape')
  }, [on, landscape])

  // One listening period per run of this effect.
  useEffect(() => {
    if (!on || !allowed || !visible || landscape) return
    // Never with a declination of 0: wait for a later start. The map is created in a child
    // effect, which runs before this one, so this is not expected to happen.
    const middle = latest.current.center()
    if (middle === null) return
    // At the map's centre, not the GPS: the compass works with location denied, and the
    // declination changes about 1° per hundreds of kilometres.
    const declination = latest.current.declinationAt(middle.latitude, middle.longitude)

    let active = true
    const listeners = new Set<(trueDeg: number) => void>()
    let delivered: number | null = null
    let waiting: number | null = null
    let frame: number | null = null
    let published = false
    const period: HeadingSource = {
      subscribe(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      current: () => delivered,
    }

    let noHeading: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      noHeading = null
      if (!active) return
      // Off either way; said only after a tap on the button (Z5): on a PC, turned on by
      // itself, it would say "no compass" on every opening.
      if (latest.current.tapped) latest.current.onNotice('compassMissing')
      latest.current.onChange(false)
    }, NO_HEADING_MS)

    function deliver() {
      frame = null
      const next = waiting
      waiting = null
      if (!active || next === null) return
      if (delivered !== null && headingDelta(next, delivered) < MIN_DELIVERED_MOVE_DEG) return
      delivered = next
      if (!published) {
        // The only render of the period: the cone subscribes now.
        published = true
        setSource(period)
      }
      for (const listener of [...listeners]) listener(next)
    }

    const stop = heading.watch((magneticDeg) => {
      if (!active) return
      if (noHeading !== null) {
        clearTimeout(noHeading)
        noHeading = null
      }
      // Only the last heading of a frame counts.
      waiting = trueHeading(magneticDeg, declination)
      if (frame === null) frame = requestAnimationFrame(deliver)
    })

    return () => {
      active = false
      stop()
      if (frame !== null) cancelAnimationFrame(frame)
      if (noHeading !== null) clearTimeout(noHeading)
      setSource(null)
    }
  }, [heading, on, allowed, visible, landscape])

  function toggle() {
    onTapped()
    // On → off, even while the permission is still unknown: just off.
    if (on) {
      onChange(false)
      return
    }
    // Inside the tap, with nothing awaited before it: iOS asks only there. Called on every
    // off → on; after the first answer iOS repeats it at once, without asking. null: an
    // answer is still pending, and this tap does nothing.
    const answer = permission.request()
    if (answer === null) return
    void answer.then((result) => {
      if (!mounted.current) return
      switch (result) {
        case 'granted':
          latest.current.onChange(true)
          return
        case 'denied':
          latest.current.onNotice('compassDenied')
          return
        case 'unsupported':
          latest.current.onNotice('compassMissing')
          return
        case 'needsGesture':
          // Not an answer: the next tap asks again.
          return
      }
    })
  }

  function askOnTap() {
    askIfUnknown(latest)
  }

  return { toggle, askOnTap, landscape, source }
}
