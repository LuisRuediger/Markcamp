import type { LocalSpecies } from '../core/localStore'

// The species picker's order (decision L4 of slice F3-3a): by common name, the text the person
// reads, compared as Portuguese (accents and ç in their place); ties by scientific name.
//
// One of the two lists ui sorts, both by what is on screen and never by id: this fixed
// catalogue, and the Lista's species line (speciesTally, slice F5-3b). The comparator lives
// here because it needs a locale, and core has none (ADR 0007).

function compareSpecies(a: LocalSpecies, b: LocalSpecies): number {
  return a.commonName.localeCompare(b.commonName, 'pt-BR') || a.scientificName.localeCompare(b.scientificName, 'pt-BR')
}

/** A new array in picker order; the input is not changed. */
export function speciesOptions(species: readonly LocalSpecies[]): readonly LocalSpecies[] {
  return species.toSorted(compareSpecies)
}
