// Whether the UI may move (slice F5-3c). The CSS keeps every animation inside
// "@media (prefers-reduced-motion: no-preference)"; this is the same question asked in JS, for
// the few places where the code waits for a slide to end (the filter panel sliding out, and the
// map's panels rising and sliding out since slice F5-4).
// False where there is no matchMedia (jsdom): the tests see the immediate path, as with "Reduzir
// movimento" on.

export function prefersMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches
}
