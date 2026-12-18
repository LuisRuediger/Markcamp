import { useEffect, useState, type TransitionEvent } from 'react'
import { useClosingEnd } from '../useClosingEnd'

// The map panels' slide (slice F5-4): the site panel and the stack panel rise from behind the
// map's bottom edge when they open with no other panel on the map (LL1), and slide back down on
// every way out that leaves the map on screen (LL2). The map screen decides both: rise, read
// once on mount, and closing. A transition on translate (styles.css, LL6): the panel mounts with
// the hidden-position modifier and loses it two frames later, once the browser has drawn it
// there, so the transition runs from below. Closing puts the modifier's position back, with the
// out curve, and the panel stops taking touches, focus and screen readers (inert) until the map
// screen unmounts it at the end of its own translate (or after useClosingEnd's fallback).

export interface PanelSlideProps {
  /** Mount below the map's edge and rise (LL1). Read on mount only; false: at rest at once. */
  rise?: boolean | undefined
  /** Sliding down (LL2): the map screen unmounts it in onClosed. */
  closing?: boolean | undefined
  /** The slide down has ended: called once per closing. */
  onClosed?: (() => void) | undefined
}

/** What the panel's section takes: its modifiers, inert, and the end of its slide. */
export interface PanelSlide {
  /** '' at rest, else ' map-panel--below' and/or ' map-panel--closing', for after the class. */
  modifiers: string
  inert: boolean
  onTransitionEnd: (event: TransitionEvent) => void
}

function noop() {}

export function usePanelSlide({ rise = false, closing = false, onClosed = noop }: PanelSlideProps): PanelSlide {
  const [below, setBelow] = useState(rise)

  // Two frames: the first one may run before the browser has drawn the panel below at all, and
  // the transition only runs from a position it has drawn. Cancelled on unmount.
  useEffect(() => {
    if (!below) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setBelow(false))
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [below])

  const handleEnd = useClosingEnd(closing, onClosed, 'translate')

  return {
    modifiers: `${below ? ' map-panel--below' : ''}${closing ? ' map-panel--closing' : ''}`,
    inert: closing,
    onTransitionEnd: handleEnd,
  }
}
