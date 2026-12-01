import { ptBR } from '../i18n/pt-BR'
import type { MapMarker, MapMarkerLook } from './mapMarkers'

// Sites at the same place become one stack "×N" (slice F4-6, decisions X2 and X3). Pure: no
// Leaflet, no React, no DOM. Sites at different places stay separate markers at every zoom
// (X11: no clustering bubbles); only sites a phone's GPS cannot tell apart are stacked.

/** The zoom the grouping is measured at: the map's maximum, where 48 px is about 25 m at Blumenau. */
export const STACK_ZOOM = 18
/** A marker's touch area: two sites closer than this at STACK_ZOOM can never both be tapped. */
export const STACK_DISTANCE_PX = 48

const TILE_SIZE = 256
/** Leaflet's SphericalMercator.MAX_LATITUDE: the projection is cut there, like the map's. */
const MAX_LATITUDE = 85.0511287798

/**
 * The attribute every site marker and stack element carries on the map, so the map screen can
 * tell a press on an item (left to its click, which closes, switches or opens a panel) from a
 * press elsewhere (which closes the open panel). Slice F4-6 put it on stacks; slice F4-7 on
 * site markers too, since tapping one now opens the site panel.
 */
export const MAP_ITEM_ATTRIBUTE = 'data-map-item'

/**
 * Spherical Web Mercator in pixels at STACK_ZOOM, with 256 px tiles: what Leaflet's EPSG3857
 * gives at that zoom. Done here rather than by the map: the grouping does not depend on the
 * map's zoom (a stack is the same at every zoom), so it needs no map at all.
 */
export function projectAtStackZoom(latitude: number, longitude: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** STACK_ZOOM
  const sin = Math.sin((Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude)) * Math.PI) / 180)
  return {
    x: scale * (longitude / 360 + 0.5),
    y: scale * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)),
  }
}

/**
 * How important a look is (X6): it orders a stack's circles and decides which marker is drawn
 * on top where markers overlap. Keyed by every look: a new look does not compile until it has one.
 */
export const LOOK_PRIORITY = {
  invalid: 5,
  active: 4,
  captured: 3,
  armed: 2,
  lost: 1,
  empty: 0,
} satisfies Record<MapMarkerLook, number>

export interface MapStack {
  /** 'stack:' and the member ids, in view order: never a bare id, so never a site's key. */
  readonly key: string
  /** The members, in the view's order (never sorted). */
  readonly ids: readonly string[]
  /** The mean of the members' coordinates: where the stack is drawn, at every zoom. */
  readonly latitude: number
  readonly longitude: number
  /** The circles drawn: the first three members' looks by priority, highest first. */
  readonly looks: readonly MapMarkerLook[]
  readonly count: number
  /** The stack's accessible name: "3 iscas no mesmo ponto". */
  readonly label: string
  /** The highest of the members' priorities. */
  readonly priority: number
}

/** A stack's key from its members' ids, in view order. */
export function stackKey(ids: readonly string[]): string {
  return `stack:${ids.join(',')}`
}

interface Group {
  /** Indexes into the markers, ascending: the view's order. */
  members: number[]
  sumX: number
  sumY: number
}

const centreX = (group: Group) => group.sumX / group.members.length
const centreY = (group: Group) => group.sumY / group.members.length

/** Two ascending index lists into one, still ascending: the view's order, with no sort. */
function mergeInOrder(first: readonly number[], second: readonly number[]): number[] {
  const merged: number[] = []
  let i = 0
  let j = 0
  while (i < first.length || j < second.length) {
    const a = first[i]
    const b = second[j]
    if (b === undefined || (a !== undefined && a < b)) {
      if (a !== undefined) merged.push(a)
      i += 1
    } else {
      merged.push(b)
      j += 1
    }
  }
  return merged
}

function toStack(members: readonly MapMarker[]): MapStack {
  const ids = members.map((marker) => marker.id)
  const count = members.length
  // Array.prototype.sort is stable: equal priority keeps the view's order.
  const looks = members.map((marker) => marker.look).sort((a, b) => LOOK_PRIORITY[b] - LOOK_PRIORITY[a])
  return {
    key: stackKey(ids),
    ids,
    latitude: members.reduce((sum, marker) => sum + marker.latitude, 0) / count,
    longitude: members.reduce((sum, marker) => sum + marker.longitude, 0) / count,
    looks: looks.slice(0, 3),
    count,
    label: ptBR.map.stackLabel(count),
    priority: Math.max(...members.map((marker) => LOOK_PRIORITY[marker.look])),
  }
}

/**
 * Sites at the same place into stacks (X3). Every site starts alone; while two groups have
 * centres closer than STACK_DISTANCE_PX at STACK_ZOOM, the closest pair merges, and the merged
 * centre is the mean of its members' pixels. Ties: the pair whose first group comes first in
 * the view's order, then whose second group does. So no two items of the result are closer
 * than STACK_DISTANCE_PX at STACK_ZOOM.
 *
 * Run once per change of the sites, never per zoom or pan. Cost: O(n³) in the worst case (up
 * to n merges, each after an O(n²) search for the closest pair), fine for the ~30–100 sites of
 * a project. Revisit if a project has hundreds of sites or a regroup is measured to be slow.
 *
 * `markers`: the sites left alone, the same objects, in view order. `stacks`: ordered by their
 * first member's place in the view. Nothing is sorted by id.
 */
export function groupSites(markers: readonly MapMarker[]): { markers: readonly MapMarker[]; stacks: readonly MapStack[] } {
  // Kept ordered by each group's first member: merging j into i (i < j) keeps that order.
  const groups: Group[] = markers.map((marker, index) => {
    const { x, y } = projectAtStackZoom(marker.latitude, marker.longitude)
    return { members: [index], sumX: x, sumY: y }
  })

  for (;;) {
    let best: { i: number; j: number; distance: number } | null = null
    for (let i = 0; i < groups.length; i += 1) {
      const a = groups[i]
      if (a === undefined) continue
      for (let j = i + 1; j < groups.length; j += 1) {
        const b = groups[j]
        if (b === undefined) continue
        const distance = Math.hypot(centreX(a) - centreX(b), centreY(a) - centreY(b))
        // Strictly closer only: on a tie the pair found first (view order) stays.
        if (distance < STACK_DISTANCE_PX && (best === null || distance < best.distance)) best = { i, j, distance }
      }
    }
    if (best === null) break
    const a = groups[best.i]
    const b = groups[best.j]
    if (a === undefined || b === undefined) break
    groups[best.i] = { members: mergeInOrder(a.members, b.members), sumX: a.sumX + b.sumX, sumY: a.sumY + b.sumY }
    groups.splice(best.j, 1)
  }

  const alone: MapMarker[] = []
  const stacks: MapStack[] = []
  for (const group of groups) {
    const members = group.members.flatMap((index) => {
      const marker = markers[index]
      return marker === undefined ? [] : [marker]
    })
    const [only] = members
    if (members.length === 1 && only !== undefined) alone.push(only)
    else stacks.push(toStack(members))
  }
  // Groups are in first-member order, so the alone markers are in view order too.
  return { markers: alone, stacks }
}
