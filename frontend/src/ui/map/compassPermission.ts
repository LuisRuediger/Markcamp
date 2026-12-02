import type { HeadingPermission, HeadingPort } from '../../core/ports'

// The compass permission, one per run of the app (decisions Z3 and Z4-b of slice F5-1). iOS
// keeps the answer only while the page lives, so neither a new session nor a remount of the
// map may forget it: App creates this once and passes it down. No React here; the map reads
// it with useSyncExternalStore.
//
// 'unknown' until a real answer: Safari's "outside a gesture" (needsGesture) is not one, and
// the next tap asks again. 'granted' or 'denied' ends it: one real request per run.

export type CompassPermissionState = 'unknown' | 'granted' | 'denied'

export interface CompassPermission {
  subscribe(listener: () => void): () => void
  getSnapshot(): CompassPermissionState
  /** heading.enable(), called before this returns (inside the caller's tap). null: one is in flight. */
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
      // First, with nothing awaited before it: iOS asks only inside the tap.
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
