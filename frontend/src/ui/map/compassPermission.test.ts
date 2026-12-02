import { describe, expect, test, vi } from 'vitest'
import type { HeadingPermission } from '../../core/ports'
import { createFakeHeading } from '../fakeHeading'
import { createCompassPermission } from './compassPermission'

function setup() {
  const fake = createFakeHeading()
  const permission = createCompassPermission(fake.port)
  const listener = vi.fn<() => void>()
  permission.subscribe(listener)
  return { fake, permission, listener }
}

test("starts 'unknown', without calling enable()", () => {
  const { fake, permission } = setup()

  expect(permission.getSnapshot()).toBe('unknown')
  expect(fake.enable).not.toHaveBeenCalled()
})

test('request() calls enable() before it returns', () => {
  const { fake, permission } = setup()

  const answer = permission.request()

  expect(answer).not.toBeNull()
  expect(fake.enable).toHaveBeenCalledOnce()
})

describe('the answer', () => {
  test.each<[HeadingPermission, string]>([
    ['granted', 'granted'],
    ['denied', 'denied'],
    ['unsupported', 'denied'],
  ])("'%s' → '%s', the listener called once, and request() resolves with the answer", async (answer, state) => {
    const { fake, permission, listener } = setup()

    const pending = permission.request()
    fake.answer(answer)

    expect(await pending).toBe(answer)
    expect(permission.getSnapshot()).toBe(state)
    expect(listener).toHaveBeenCalledOnce()
  })

  test("'needsGesture': stays 'unknown', no listener call; the next request() calls enable() again", async () => {
    const { fake, permission, listener } = setup()

    const first = permission.request()
    fake.answer('needsGesture')
    expect(await first).toBe('needsGesture')

    expect(permission.getSnapshot()).toBe('unknown')
    expect(listener).not.toHaveBeenCalled()
    expect(permission.request()).not.toBeNull()
    expect(fake.enable).toHaveBeenCalledTimes(2)
  })
})

test('a second request() while one is in flight: null, and no enable()', async () => {
  const { fake, permission } = setup()

  const first = permission.request()
  expect(permission.request()).toBeNull()
  expect(fake.enable).toHaveBeenCalledOnce()

  fake.answer('granted')
  await first
  // Answered: a later request() asks again (iOS repeats the answer at once).
  expect(permission.request()).not.toBeNull()
  expect(fake.enable).toHaveBeenCalledTimes(2)
})

test('listeners only on a change: the same answer twice calls them once; unsubscribed, never', async () => {
  const { fake, permission, listener } = setup()
  const other = vi.fn<() => void>()
  const unsubscribe = permission.subscribe(other)
  unsubscribe()

  const first = permission.request()
  fake.answer('granted')
  await first
  const second = permission.request()
  fake.answer('granted')
  await second

  expect(listener).toHaveBeenCalledOnce()
  expect(other).not.toHaveBeenCalled()
})
