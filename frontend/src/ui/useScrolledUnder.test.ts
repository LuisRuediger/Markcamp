import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { useScrolledUnder } from './useScrolledUnder'

/** An IntersectionObserver the test drives: report() delivers one entry for the observed element. */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  readonly observed: Element[] = []
  readonly disconnect = vi.fn()
  private readonly callback: IntersectionObserverCallback
  readonly options: IntersectionObserverInit | undefined
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.options = options
    FakeIntersectionObserver.instances.push(this)
  }
  observe(element: Element) {
    this.observed.push(element)
  }
  report(isIntersecting: boolean) {
    const entry = { isIntersecting, target: this.observed[0] } as IntersectionObserverEntry
    act(() => this.callback([entry], this as unknown as IntersectionObserver))
  }
}

afterEach(() => {
  FakeIntersectionObserver.instances = []
  vi.unstubAllGlobals()
})

function renderWithSentinel() {
  const sentinel = { current: document.createElement('div') }
  return { sentinel, ...renderHook(() => useScrolledUnder(sentinel)) }
}

describe('useScrolledUnder (JJ6 of slice F5-3c)', () => {
  test('(m8) true while the sentinel is out of the viewport, false once it is back', () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    const { sentinel, result } = renderWithSentinel()
    const observer = FakeIntersectionObserver.instances[0]
    if (observer === undefined) throw new Error('no observer')

    expect(FakeIntersectionObserver.instances).toHaveLength(1)
    expect(observer.observed).toEqual([sentinel.current])
    expect(observer.options).toEqual({ threshold: 0 })
    expect(result.current).toBe(false)

    observer.report(false)
    expect(result.current).toBe(true)

    observer.report(true)
    expect(result.current).toBe(false)
  })

  test('(m8) no IntersectionObserver (jsdom): false, nothing thrown', () => {
    expect(typeof IntersectionObserver).toBe('undefined')

    const { result } = renderWithSentinel()

    expect(result.current).toBe(false)
  })

  test('(m8) unmount disconnects the observer', () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    const { unmount } = renderWithSentinel()
    const observer = FakeIntersectionObserver.instances[0]
    if (observer === undefined) throw new Error('no observer')
    expect(observer.disconnect).not.toHaveBeenCalled()

    unmount()

    expect(observer.disconnect).toHaveBeenCalledTimes(1)
  })
})
