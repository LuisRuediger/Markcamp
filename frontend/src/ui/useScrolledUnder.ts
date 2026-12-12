import { useEffect, useState, type RefObject } from 'react'

// Whether something has scrolled under the Lista's fixed top (decision JJ6 of slice F5-3c), to
// give the numbers card its shadow. One IntersectionObserver on a sentinel at the document's
// top, root the viewport: the browser calls it only when the sentinel enters or leaves, never on
// every frame of a scroll, so no scroll listener. True while the sentinel is out of the viewport.
// False, and no observer, where there is no IntersectionObserver (jsdom).

export function useScrolledUnder(sentinel: RefObject<HTMLElement | null>): boolean {
  const [under, setUnder] = useState(false)

  useEffect(() => {
    const element = sentinel.current
    if (element === null || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        // The last entry is the newest, if a scroll queued more than one.
        const entry = entries[entries.length - 1]
        if (entry !== undefined) setUnder(!entry.isIntersecting)
      },
      { threshold: 0 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [sentinel])

  return under
}
