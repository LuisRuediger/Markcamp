import type { LocalSpecies } from '../core/localStore'
import type { SpeciesCount } from '../core/projectStats'

// The Lista's species line (decision II4 of slice F5-3b): the captures by species, most frequent
// first, ties by common name compared as Portuguese, then the captures with no species apart.
// The ordering lives here, not in core, because it needs a locale and core has none (ADR 0007),
// as with speciesOptions.

export interface SpeciesTally {
  /** The named species, in the line's order. */
  readonly named: readonly { readonly commonName: string; readonly count: number }[]
  /** Captures with no species: shown last, apart. 0 when there is none. */
  readonly withoutSpecies: number
}

/**
 * An id not in the catalogue is left out of the line: there is no name to show for it. Its
 * captures still count in the project's "capturas" (projectStats), so the line may add up to
 * less than that number. It does not happen with the catalogue the server sends.
 */
export function speciesTally(entries: readonly SpeciesCount[], species: readonly LocalSpecies[]): SpeciesTally {
  const commonNames = new Map(species.map((candidate) => [candidate.id, candidate.commonName]))
  const named: { commonName: string; count: number }[] = []
  let withoutSpecies = 0
  for (const { speciesId, count } of entries) {
    if (speciesId === null) {
      withoutSpecies += count
      continue
    }
    const commonName = commonNames.get(speciesId)
    if (commonName !== undefined) named.push({ commonName, count })
  }
  named.sort((a, b) => b.count - a.count || a.commonName.localeCompare(b.commonName, 'pt-BR'))
  return { named, withoutSpecies }
}
