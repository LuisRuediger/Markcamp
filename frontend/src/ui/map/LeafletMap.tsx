import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import type { GeoReading } from '../../core/ports'
import { LOOK_PRIORITY, MAP_ITEM_ATTRIBUTE, type MapStack } from './mapGroups'
import { initialView, type MapMarker, type MapMarkerLook, type MapView } from './mapMarkers'
import type { HeadingSource } from './useCompass'

// The only file that imports leaflet (decision R1 of slice F4-1, enforced in .oxlintrc.json).
// Leaflet is used directly, without a React wrapper: this component creates the map once in
// an effect, owns it, and removes it on unmount. React renders the div; Leaflet draws inside
// it. Markers are kept in sync with the `markers` and `stacks` props by key (a site's id, a
// stack's key), and the device's position with
// the `position` prop, so the map is never recreated because the data or the position changed.
// The heading cone follows the `heading` source's deliveries, written straight into its SVG.

/**
 * Thunderforest Landscape. {r} is "@2x" on retina screens. The service worker keeps these tiles
 * as they are viewed, so a place viewed once has a background offline (ADR 0007 decision 10;
 * the rule is in frontend/tileCache.ts).
 */
const TILE_URL = 'https://api.thunderforest.com/landscape/{z}/{x}/{y}{r}.png?apikey='

const ATTRIBUTION =
  '<a href="https://www.thunderforest.com/">&copy; Thunderforest</a>, ' +
  '<a href="https://www.openstreetmap.org/copyright">&copy; OpenStreetMap</a>'

/** Where a project with no site starts: the whole of Brazil. */
const BRAZIL: L.LatLngTuple = [-14.2, -51.9]
const BRAZIL_ZOOM = 4
/** Fitting every site never zooms closer than this: two sites side by side stay in context. */
const FIT_MAX_ZOOM = 17
const FIT_PADDING: L.PointTuple = [48, 48]
/**
 * Centring on the position never leaves the map farther out than this: 18, where the scale reads
 * 50 m (decision CC2, replacing the 17 of decision U5-b of slice F4-3). 18 is also the map's
 * maxZoom, so in practice centring always lands at 18.
 */
const CENTER_MIN_ZOOM = 18

/** The position's accuracy circle: #2563EB (--color-position) at 0.35 is rgba(37, 99, 235, 0.35). */
const ACCURACY_STYLE: L.CircleMarkerOptions = {
  color: '#2563EB',
  opacity: 0.35,
  weight: 1,
  fillColor: '#3B82F6',
  fillOpacity: 0.18,
  interactive: false,
}

const PULSE_ICON =
  '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
  'stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h4l2.5-6 5 12 2.5-6h6"/></svg>'
// Captured: a bee on honey (decision U4-b of slice F4-3), so no marker is blue like the position.
const BEE_ICON =
  '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-on-honey)" ' +
  'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  '<ellipse cx="7" cy="10.5" rx="3.4" ry="2.1" transform="rotate(-28 7 10.5)"/>' +
  '<ellipse cx="17" cy="10.5" rx="3.4" ry="2.1" transform="rotate(28 17 10.5)"/>' +
  '<circle cx="12" cy="5.6" r="2"/><ellipse cx="12" cy="14.6" rx="4.4" ry="6"/>' +
  '<path d="M7.8 13.1h8.4M7.9 16.6h8.2"/></svg>'

// Keyed by every look: a new look does not compile until it has its inner content.
const INNER = {
  empty: '',
  armed: '',
  active: PULSE_ICON,
  captured: BEE_ICON,
  lost: '',
  invalid: '<span aria-hidden="true">?</span>',
} satisfies Record<MapMarkerLook, string>

function markerIcon(look: MapMarkerLook, open: boolean): L.DivIcon {
  // A custom className also drops Leaflet's default white box. The div is the 48 px touch
  // area; the circle drawn inside it is smaller and lets touches through to the div. Open: the
  // site whose panel is open, ringed like the open stack (slice F4-7).
  return L.divIcon({
    className: `map-marker map-marker--${look}${open ? ' map-marker--open' : ''}`,
    html: `<span class="map-marker__dot">${INNER[look]}</span>`,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
  })
}

/**
 * A stack (slice F4-6): a 52 px touch area with up to three circles offset diagonally, the
 * highest priority in front, and a "×N" badge. Each circle carries the site markers' look
 * class, so the colours cannot drift from theirs; the stack's own CSS only sizes and places it.
 * Ringed: its panel is open, or the open site panel's site is in it (slice F4-7).
 */
function stackIcon(stack: MapStack, ringed: boolean): L.DivIcon {
  // Drawn back to front: the last one in the HTML is in front.
  const circles = stack.looks
    .map(
      (look, place) =>
        `<span class="map-stack__item map-stack__item--${place} map-marker--${look}">` +
        `<span class="map-marker__dot">${INNER[look]}</span></span>`,
    )
    .reverse()
    .join('')
  return L.divIcon({
    className: ringed ? 'map-stack map-stack--open' : 'map-stack',
    html: `${circles}<span class="map-stack__badge" aria-hidden="true">×${stack.count}</span>`,
    iconSize: [52, 52],
    iconAnchor: [26, 26],
  })
}

/**
 * Leaflet's z-index of a marker is its y position on the map plus its zIndexOffset. Items
 * that overlap are less than 52 px apart (two stacks; 50 for a stack and a site, 48 for two
 * sites), so 100 per level of priority always puts the more important one on top (decision
 * X6), whatever their y.
 */
const PRIORITY_Z_STEP = 100

/** reveal() leaves an item alone while it is at least this far inside the visible strip. */
const REVEAL_MARGIN_PX = 32

/**
 * The view's centre that puts the point at container point (x, y) at zoom z: the point moved
 * back by (x, y)'s offset from the container's middle. Shared by placeAt and bringIntoView.
 */
function centreFor(map: L.Map, point: L.LatLngExpression, z: number, x: number, y: number): L.LatLng {
  const size = map.getSize()
  const offset = L.point(x - size.x / 2, y - size.y / 2)
  return map.unproject(map.project(point, z).subtract(offset), z)
}

/** A site marker or a stack, as the map draws it: one keyed sync for both. */
interface Drawn {
  /** A site's id, or a stack's key ("stack:…", never a bare id). */
  readonly key: string
  readonly latitude: number
  readonly longitude: number
  readonly label: string
  /** Whatever the icon is drawn from: a change rebuilds the icon. */
  readonly look: string
  /** Its aria-expanded: a site's panel, or a stack's own panel (never the site panel of a member). */
  readonly expanded: boolean
  readonly zIndexOffset: number
  readonly icon: () => L.DivIcon
  /** What a click, Enter or Space does. */
  readonly select: () => void
}

interface MarkerEntry {
  readonly marker: L.Marker
  /** One function per marker: addEventListener ignores a second registration of the same one. */
  readonly onKeyDown: (event: KeyboardEvent) => void
  current: Drawn
}

/**
 * The icon's element gets the accessible name, its state, the map item attribute and the
 * keyboard handler again after every setIcon: Leaflet may give it a new element (it reuses the
 * old div for a divIcon, and then the same listener is not added twice). Not interactive
 * (slice F5-1, while the New site crosshair is open): out of the tab order, and presses go
 * through it to the map, so a drag that starts on it drags the map.
 */
function decorate(entry: MarkerEntry, interactive: boolean) {
  const element = entry.marker.getElement()
  if (element === undefined) return
  const { label, expanded } = entry.current
  element.setAttribute('aria-label', label)
  element.setAttribute('aria-expanded', String(expanded))
  element.setAttribute(MAP_ITEM_ATTRIBUTE, '')
  element.addEventListener('keydown', entry.onKeyDown)
  element.tabIndex = interactive ? 0 : -1
  element.style.pointerEvents = interactive ? '' : 'none'
}

/**
 * The device's position: a dot the size of nothing to touch. Above the site markers, but it
 * takes no touch (interactive: false, so leaflet.css lets touches through to the site under
 * it) and no focus (keyboard: false: in Leaflet 1.9.4 keyboard is independent of interactive,
 * and would add tabindex="0" and role="button").
 */
const POSITION_ICON = L.divIcon({ className: 'map-position', html: '', iconSize: [20, 20], iconAnchor: [10, 10] })

interface PositionLayers {
  readonly accuracy: L.Circle
  readonly dot: L.Marker
}

/** Gives every cone its own gradient id: two maps on one page must not share one. */
let coneCount = 0

/**
 * The heading cone (decision W8 of slice F4-5): about 50° wide and 56 px long, pointing up
 * from the centre of a 120 × 120 icon, fading outwards. Rotated by plus the true heading: the
 * map has north up.
 */
function coneIcon(gradientId: string): L.DivIcon {
  return L.divIcon({
    className: 'map-heading',
    html:
      `<svg aria-hidden="true" width="120" height="120" viewBox="0 0 120 120"><defs>` +
      `<radialGradient id="${gradientId}" cx="60" cy="60" r="56" gradientUnits="userSpaceOnUse">` +
      `<stop offset="0" stop-color="#2563EB" stop-opacity="0.55"/>` +
      `<stop offset="1" stop-color="#3B82F6" stop-opacity="0.06"/></radialGradient></defs>` +
      `<path class="map-heading__cone" d="M60 60 L36.3 9.2 A56 56 0 0 1 83.7 9.2 Z" fill="url(#${gradientId})"/></svg>`,
    iconSize: [120, 120],
    iconAnchor: [60, 60],
  })
}

interface ConeLayer {
  readonly marker: L.Marker
  /** The path the rotation is written into; null only if Leaflet gave no element. */
  readonly path: SVGPathElement | null
}

function rotateCone(cone: ConeLayer, trueDeg: number) {
  cone.path?.setAttribute('transform', `rotate(${trueDeg} 60 60)`)
}

/** What a screen can ask of the map: events, not state (decision U5-b of slice F4-3). */
export interface LeafletMapHandle {
  /**
   * Centres the map on the point, at the current zoom or CENTER_MIN_ZOOM (18, CC2), whichever is
   * closer: with 18 as the map's maximum, at 18.
   */
  centerOn(latitude: number, longitude: number): void
  /** Whether the user has pressed, scrolled or typed on the map since it was created. */
  touchedByUser(): boolean
  /** The map's current centre; null before the map exists (decision W4 of slice F4-5). */
  center(): { latitude: number; longitude: number } | null
  /** Focuses a site's or a stack's element by its key; nothing when it is not on the map (slice F4-6). */
  focusItem(key: string): void
  /** The map point at a container point (x, y); null before the map exists (slice F5-1). */
  pointAt(x: number, y: number): { latitude: number; longitude: number } | null
  /**
   * Sets the view so the point lands at container point (x, y), at this zoom clamped to the
   * map's maximum (slice F5-1: the New site crosshair is not at the map's centre). Reported
   * by onViewChange like any move.
   */
  placeAt(latitude: number, longitude: number, zoom: number, x: number, y: number): void
  /**
   * Pans the map vertically, without zooming, so the item with this key (a site's id or a
   * stack's key) is in the middle of the strip left between `insets.top` and `insets.bottom`
   * pixels from the map's edges; nothing when it is already 32 px inside it, or not on the map
   * (slice F4-7: the site panel must not cover its site).
   */
  reveal(key: string, insets: { top: number; bottom: number }): void
  /**
   * Zooms to the current zoom or `minZoom`, whichever is closer, clamped to the map's maximum,
   * and puts the item with this key (a site's id or a stack's key) halfway across, in the
   * middle of the strip between `insets.top` and `insets.bottom` pixels from the map's edges,
   * even when it is already visible; nothing when it is not on the map (slice F5-2a: a site
   * opened from the Lista). Reported by onViewChange like any move.
   */
  bringIntoView(key: string, insets: { top: number; bottom: number }, minZoom: number): void
}

export interface LeafletMapProps {
  /** The sites drawn alone; those at the same place as another are in `stacks` (slice F4-6). */
  markers: readonly MapMarker[]
  stacks: readonly MapStack[]
  /** The open stack's key: its element is expanded and ringed. null: none open. */
  openStack: string | null
  /**
   * The site whose panel is open (slice F4-7): its marker is expanded and ringed, or, inside a
   * stack, that stack is ringed (its aria-expanded stays its own panel's). null: none open.
   */
  openSite: string | null
  /** Thunderforest API key, from main.tsx. Goes only into the tile URL; never logged. */
  tileApiKey: string
  /**
   * Where the map starts. Read only when the map is created; null fits every marker
   * (initialView). Later changes of this prop or of `markers` never move the map.
   */
  startView: MapView | null
  onSelect: (id: string) => void
  /** A stack's click, Enter or Space, with its members' ids; never onSelect. */
  onSelectStack: (ids: readonly string[]) => void
  /**
   * false (slice F5-1, the New site crosshair): sites and stacks are drawn but do nothing on
   * click, Enter or Space, are out of the tab order and let presses through to the map. The
   * same elements either way: never rebuilt for this. Default true.
   */
  itemsInteractive?: boolean
  /** After every move or zoom after the starting view: the user's, and centerOn's. */
  onViewChange: (view: MapView) => void
  /** The device's position, drawn as a dot with its accuracy circle; null draws nothing. */
  position: GeoReading | null
  /** The compass, while on and delivering: a cone on the position. null draws none. */
  heading: HeadingSource | null
  ref?: Ref<LeafletMapHandle>
}

function LeafletMap({
  markers,
  stacks,
  openStack,
  openSite,
  tileApiKey,
  startView,
  onSelect,
  onSelectStack,
  itemsInteractive = true,
  onViewChange,
  position,
  heading,
  ref,
}: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const entriesRef = useRef(new Map<string, MarkerEntry>())
  const positionRef = useRef<PositionLayers | null>(null)
  const coneRef = useRef<ConeLayer | null>(null)
  const touchedRef = useRef(false)
  // The latest props, for code that runs inside Leaflet's handlers or only at creation.
  // Updated in the first effect, so the effects below always read this render's values.
  const latest = useRef({ markers, stacks, startView, onSelect, onSelectStack, onViewChange, itemsInteractive })

  useEffect(() => {
    latest.current = { markers, stacks, startView, onSelect, onSelectStack, onViewChange, itemsInteractive }
  })

  // The map: created once (per key), removed on unmount. Under StrictMode, dev runs this
  // twice (create, remove, create); remove() frees the div for the second create.
  useEffect(() => {
    const container = containerRef.current
    if (container === null) return
    const map = L.map(container, {
      zoomControl: false,
      attributionControl: false,
      minZoom: 3,
      maxZoom: 18,
    })
    L.control.attribution({ prefix: false }).addTo(map)
    // Metres only, bottom left (decision V7 of slice F4-4a); styled in styles.css.
    L.control.scale({ position: 'bottomleft', metric: true, imperial: false }).addTo(map)
    // crossOrigin: a CORS request (img.crossOrigin = ''). Without it the response is opaque
    // (status 0) and the service worker refuses to keep it (decision V4 of slice F4-4a).
    L.tileLayer(TILE_URL + encodeURIComponent(tileApiKey), {
      attribution: ATTRIBUTION,
      maxZoom: 18,
      crossOrigin: true,
    }).addTo(map)

    const { markers: first, stacks: firstStacks, startView: saved } = latest.current
    if (saved !== null) {
      map.setView([saved.latitude, saved.longitude], saved.zoom)
    } else {
      const view = initialView([...first, ...firstStacks])
      switch (view.kind) {
        case 'empty':
          map.setView(BRAZIL, BRAZIL_ZOOM)
          break
        case 'point':
          map.setView([view.latitude, view.longitude], view.zoom)
          break
        case 'bounds':
          map.fitBounds(
            [
              [view.south, view.west],
              [view.north, view.east],
            ],
            { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM },
          )
          break
      }
    }
    // After the starting view, so only later moves are reported: the user's and centerOn's.
    map.on('moveend', () => {
      const center = map.getCenter()
      latest.current.onViewChange({ latitude: center.lat, longitude: center.lng, zoom: map.getZoom() })
    })

    // Any press, wheel or key on the map counts as the user's (Leaflet's dragstart alone would
    // miss a pinch). On the container, so marker presses count too.
    touchedRef.current = false
    const touched = () => {
      touchedRef.current = true
    }
    container.addEventListener('pointerdown', touched)
    container.addEventListener('wheel', touched)
    container.addEventListener('keydown', touched)

    mapRef.current = map
    const entries = entriesRef.current
    return () => {
      mapRef.current = null
      // The markers, the position and the cone belonged to this map: the next one starts with none.
      entries.clear()
      positionRef.current = null
      coneRef.current = null
      container.removeEventListener('pointerdown', touched)
      container.removeEventListener('wheel', touched)
      container.removeEventListener('keydown', touched)
      map.remove()
    }
  }, [tileApiKey])

  useImperativeHandle(
    ref,
    (): LeafletMapHandle => ({
      centerOn(latitude, longitude) {
        const map = mapRef.current
        if (map === null) return
        // The map's maxZoom still holds: setView clamps to it.
        map.setView([latitude, longitude], Math.max(map.getZoom(), CENTER_MIN_ZOOM))
      },
      touchedByUser: () => touchedRef.current,
      center() {
        const map = mapRef.current
        if (map === null) return null
        const middle = map.getCenter()
        return { latitude: middle.lat, longitude: middle.lng }
      },
      pointAt(x, y) {
        const map = mapRef.current
        if (map === null) return null
        const point = map.containerPointToLatLng([x, y])
        return { latitude: point.lat, longitude: point.lng }
      },
      placeAt(latitude, longitude, zoom, x, y) {
        const map = mapRef.current
        if (map === null) return
        const z = Math.min(zoom, map.getMaxZoom())
        map.setView(centreFor(map, [latitude, longitude], z, x, y), z)
      },
      focusItem(key) {
        entriesRef.current.get(key)?.marker.getElement()?.focus()
      },
      reveal(key, insets) {
        const map = mapRef.current
        const entry = entriesRef.current.get(key)
        if (map === null || entry === undefined) return
        const { y } = map.latLngToContainerPoint(entry.marker.getLatLng())
        const top = insets.top
        const bottom = map.getSize().y - insets.bottom
        if (y >= top + REVEAL_MARGIN_PX && y <= bottom - REVEAL_MARGIN_PX) return
        // Positive dy moves the view down, so the item goes up by dy on the screen.
        map.panBy([0, y - (top + bottom) / 2])
      },
      bringIntoView(key, insets, minZoom) {
        const map = mapRef.current
        const entry = entriesRef.current.get(key)
        if (map === null || entry === undefined) return
        const z = Math.min(Math.max(map.getZoom(), minZoom), map.getMaxZoom())
        const size = map.getSize()
        const middle = (insets.top + (size.y - insets.bottom)) / 2
        map.setView(centreFor(map, entry.marker.getLatLng(), z, size.x / 2, middle), z)
      },
    }),
    [],
  )

  // Sites and stacks by key: add the new ones, remove the gone ones, update the changed ones.
  // A stack whose members change has a new key: the old one is removed, a new one added.
  useEffect(() => {
    const map = mapRef.current
    if (map === null) return
    const entries = entriesRef.current
    const wanted = new Set<string>()
    const drawn: Drawn[] = [
      ...markers.map((site): Drawn => {
        const open = site.id === openSite
        return {
          key: site.id,
          latitude: site.latitude,
          longitude: site.longitude,
          label: site.label,
          look: `${site.look}${open ? ' open' : ''}`,
          expanded: open,
          zIndexOffset: PRIORITY_Z_STEP * LOOK_PRIORITY[site.look],
          icon: () => markerIcon(site.look, open),
          select: () => latest.current.onSelect(site.id),
        }
      }),
      ...stacks.map((stack): Drawn => {
        const open = stack.key === openStack
        const ringed = open || (openSite !== null && stack.ids.includes(openSite))
        return {
          key: stack.key,
          latitude: stack.latitude,
          longitude: stack.longitude,
          label: stack.label,
          look: `${stack.looks.join(' ')} ${stack.count}${ringed ? ' open' : ''}`,
          expanded: open,
          zIndexOffset: PRIORITY_Z_STEP * stack.priority,
          icon: () => stackIcon(stack, ringed),
          select: () => latest.current.onSelectStack(stack.ids),
        }
      }),
    ]

    for (const next of drawn) {
      wanted.add(next.key)
      const entry = entries.get(next.key)
      if (entry === undefined) {
        const marker = L.marker([next.latitude, next.longitude], {
          icon: next.icon(),
          keyboard: true,
          zIndexOffset: next.zIndexOffset,
        })
        const created: MarkerEntry = {
          marker,
          current: next,
          onKeyDown: (event) => {
            if (!latest.current.itemsInteractive) return
            // Leaflet 1.9.4 makes the icon focusable (role="button") but does not turn these
            // keys into a click.
            if (event.key === 'Enter' || event.key === ' ') {
              if (event.key === ' ') event.preventDefault()
              created.current.select()
            }
          },
        }
        marker.on('click', () => {
          if (latest.current.itemsInteractive) created.current.select()
        })
        marker.addTo(map)
        entries.set(next.key, created)
        decorate(created, latest.current.itemsInteractive)
        continue
      }
      const previous = entry.current
      entry.current = next
      if (previous.latitude !== next.latitude || previous.longitude !== next.longitude) {
        entry.marker.setLatLng([next.latitude, next.longitude])
      }
      if (previous.zIndexOffset !== next.zIndexOffset) entry.marker.setZIndexOffset(next.zIndexOffset)
      if (previous.look !== next.look || previous.label !== next.label || previous.expanded !== next.expanded) {
        entry.marker.setIcon(next.icon())
        decorate(entry, latest.current.itemsInteractive)
      }
    }

    for (const [key, entry] of entries) {
      if (wanted.has(key)) continue
      entry.marker.remove()
      entries.delete(key)
    }
    // tileApiKey: a new key recreates the map (above), and the new map starts with no marker.
  }, [markers, stacks, openStack, openSite, tileApiKey])

  // Interactive or not: the same elements, decorated again (the sync above decorates new ones
  // and new icons with the current value).
  useEffect(() => {
    for (const entry of entriesRef.current.values()) decorate(entry, itemsInteractive)
  }, [itemsInteractive])

  // The position: created on the first one, moved on the next ones, removed on null.
  useEffect(() => {
    const map = mapRef.current
    if (map === null) return
    const layers = positionRef.current
    if (position === null) {
      layers?.accuracy.remove()
      layers?.dot.remove()
      positionRef.current = null
      return
    }
    const latLng: L.LatLngTuple = [position.latitude, position.longitude]
    if (layers === null) {
      // L.circle, in metres: it grows and shrinks with the zoom (an L.circleMarker is in pixels).
      const accuracy = L.circle(latLng, { ...ACCURACY_STYLE, radius: position.accuracyM }).addTo(map)
      const dot = L.marker(latLng, { icon: POSITION_ICON, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map)
      // The accessible information is on the centre button.
      dot.getElement()?.setAttribute('aria-hidden', 'true')
      positionRef.current = { accuracy, dot }
      return
    }
    layers.accuracy.setLatLng(latLng)
    layers.accuracy.setRadius(position.accuracyM)
    layers.dot.setLatLng(latLng)
    // tileApiKey: a new key recreates the map (above), and the new map starts with no position.
  }, [position, tileApiKey])

  // The cone: only with both a heading source and a position. Created on the first pair,
  // moved with the position like the dot, removed when either goes null.
  useEffect(() => {
    const map = mapRef.current
    if (map === null) return
    const cone = coneRef.current
    if (heading === null || position === null) {
      cone?.marker.remove()
      coneRef.current = null
      return
    }
    const latLng: L.LatLngTuple = [position.latitude, position.longitude]
    let layer = cone
    if (layer === null) {
      coneCount += 1
      // Above the sites, under the dot (1000); takes no touch and no focus. The sites' offsets
      // go up to 500 (priority 5 × 100) and an item that overlaps the cone is less than 86 px
      // from it in y (half the cone, 60, plus half a stack, 26): 900 beats 500 + 86. The dot
      // the same way: half the dot, 10, plus 26 = 36, and 1000 beats 500 + 36.
      const marker = L.marker(latLng, {
        icon: coneIcon(`map-heading-gradient-${coneCount}`),
        interactive: false,
        keyboard: false,
        zIndexOffset: 900,
      }).addTo(map)
      const element = marker.getElement()
      element?.setAttribute('aria-hidden', 'true')
      layer = { marker, path: element?.querySelector('path') ?? null }
      coneRef.current = layer
    } else {
      layer.marker.setLatLng(latLng)
    }
    // A late start (the cone is created when the first position comes) or a new source.
    const now = heading.current()
    if (now !== null) rotateCone(layer, now)
    // tileApiKey: a new key recreates the map (above), and the new map starts with no cone.
  }, [heading, position, tileApiKey])

  // The cone's rotation, on every delivery of the current source.
  useEffect(() => {
    if (heading === null) return
    return heading.subscribe((trueDeg) => {
      const cone = coneRef.current
      if (cone !== null) rotateCone(cone, trueDeg)
    })
  }, [heading])

  return <div ref={containerRef} className="leaflet-map" />
}

export default LeafletMap
