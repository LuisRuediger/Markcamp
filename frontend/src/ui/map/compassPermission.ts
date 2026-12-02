import type { HeadingPermission, HeadingPort } from '../../core/ports'

// The compass permission, one per run of the app (decisions Z3 and Z4-b of slice F5-1, Z4-c
// and Z6 of slice F5-1b). iOS keeps the answer only while the page lives, so neither a new
// session nor a remount of the map may forget it: App creates this once and passes it down. No
// React here; the map reads it with useSyncExternalStore.
//
// 'unknown' until a real answer. 'needsGesture' is not a real answer: any failure to show the
// prompt (Z4-c), and a later attempt asks again. 'granted' or 'denied' ends it: one real
// request per run.

export type CompassPermissionState = 'unknown' | 'granted' | 'denied'

export interface CompassPermission {
  subscribe(listener: () => void): () => void
  getSnapshot(): CompassPermissionState
  /**
   * heading.enable(), called before this returns (inside the caller's tap, when there is one).
   * null: one is in flight.
   */
  request(): Promise<HeadingPermission> | null
}

export function createCompassPermission(heading: HeadingPort): CompassPermission {
  let state: CompassPermissionState = 'unknown'
  let inFlight = false
  const listeners = new Set<() => void>()

  function set(next: CompassPermissionState) {
    if (next === state) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => state,
    request() {
      if (inFlight) return null
      inFlight = true
      // First, with nothing awaited before it: iOS may ask only inside a tap.
      const answer = heading.enable()
      return answer.then((permission) => {
        inFlight = false
        switch (permission) {
          case 'granted':
            set('granted')
            break
          case 'denied':
          case 'unsupported':
            set('denied')
            break
          case 'needsGesture':
            break
        }
        return permission
      })
    },
  }
}
