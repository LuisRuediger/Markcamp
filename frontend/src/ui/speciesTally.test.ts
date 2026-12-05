import { expect, test } from 'vitest'
import type { LocalSpecies } from '../core/localStore'
import { speciesTally } from './speciesTally'

const CATALOGUE: readonly LocalSpecies[] = [
  { id: 'sp-bora', commonName: 'Borá', scientificName: 'Tetragona clavipes' },
  { id: 'sp-apis', commonName: 'Ápis', scientificName: 'Apis mellifera' },
  { id: 'sp-jatai', commonName: 'Jataí', scientificName: 'Tetragonisca angustula' },
  { id: 'sp-manda', commonName: 'Mandaçaia', scientificName: 'Melipona quadrifasciata' },
]

test('(k5) by count descending, a tie by Portuguese order, an unknown id left out, no species apart', () => {
  // "Ápis" before "Borá" in Portuguese; by code point "Á" (U+00C1) comes after "B".
  expect(['Ápis', 'Borá'].sort()).toEqual(['Borá', 'Ápis'])

  const tally = speciesTally(
    [
      { speciesId: 'sp-bora', count: 1 },
      { speciesId: null, count: 2 },
      { speciesId: 'sp-gone', count: 5 },
      { speciesId: 'sp-apis', count: 1 },
      { speciesId: 'sp-jatai', count: 3 },
    ],
    CATALOGUE,
  )

  expect(tally).toEqual({
    named: [
      { commonName: 'Jataí', count: 3 },
      { commonName: 'Ápis', count: 1 },
      { commonName: 'Borá', count: 1 },
    ],
    withoutSpecies: 2,
  })
})

test('no capture: nothing named, 0 without species', () => {
  expect(speciesTally([], CATALOGUE)).toEqual({ named: [], withoutSpecies: 0 })
})
