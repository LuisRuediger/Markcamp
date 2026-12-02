import { expect, test } from 'vitest'
import { keyboardLift } from './keyboardLift'

test.each([
  ['keyboard closed: the viewport ends at the bottom of the map screen', 780, 780, 0],
  ['keyboard closed: the viewport ends below it (the bar under the map)', 780, 844, 0],
  ['keyboard open: the difference', 780, 444, 336],
  ['keyboard open: rounded', 780.4, 443.7, 337],
])('%s', (_name, mainBottom, viewportBottom, lift) => {
  expect(keyboardLift(mainBottom, viewportBottom)).toBe(lift)
})
