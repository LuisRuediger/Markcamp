import { useEffect, useRef, type AnimationEvent, type TransitionEvent } from 'react'

// The end of a panel's slide out (JJ2 of slice F5-3c, LL8 of slice F5-4): the Lista's filter
// panel, and the map's site and stack panels. While closing is true, onClosed is called once:
// at the end of the panel's own slide, or after a fallback timer, whichever comes first. The
// caller unmounts the panel in onClosed, which also clears the timer.

/**
 * Every slide out lasts 200 ms (styles.css). Its end event can be missed (the app sent to the
 * background mid-slide, or nothing left to move), so the panel is closed after this anyway.
 */
const CLOSING_FALLBACK_MS = 300

/** Runs run unless done says it already ran. */
function runOnce(done: { current: boolean }, run: () => void) {
  if (done.current) return
  done.current = true
  run()
}

/**
 * The handler for the panel's onAnimationEnd (a keyframe slide) or onTransitionEnd (a
 * transition): only the panel's own end counts, never one from a child, which bubbles up to it
 * too (a press look, a row's cascade), and with property, only a transition of that property.
 * Before closing (the slide up on open) it does nothing.
 */
export function useClosingEnd(
  closing: boolean,
  onClosed: () => void,
  property?: string,
): (event: AnimationEvent | TransitionEvent) => void {
  // The latest onClosed, for the timer started when closing turned true.
  const onClosedRef = useRef(onClosed)
  const closedRef = useRef(false)

  useEffect(() => {
    onClosedRef.current = onClosed
  })

  // The fallback: cleared on unmount, which onClosed causes when the end event came first.
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(() => runOnce(closedRef, () => onClosedRef.current()), CLOSING_FALLBACK_MS)
    return () => clearTimeout(timer)
  }, [closing])

  return (event) => {
    if (event.target !== event.currentTarget || !closing) return
    if (property !== undefined && (!('propertyName' in event) || event.propertyName !== property)) return
    runOnce(closedRef, onClosed)
  }
}
