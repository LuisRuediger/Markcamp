import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type SyntheticEvent,
} from 'react'
import type { LocalCommands } from '../core/localCommands'
import type { BaitSiteView, ProjectListEntry, ProjectView } from '../core/localMerge'
import type { LocalSession } from '../core/localSession'
import type { LocalSpecies, Observable } from '../core/localStore'
import type { GeolocationPort, HeadingPort } from '../core/ports'
import { ptBR } from './i18n/pt-BR'
import { canRecord } from './map/canRecord'
import CompassButton from './map/CompassButton'
import type { CompassPermission } from './map/compassPermission'
import { declinationDeg } from './map/declination'
import { keyboardLift } from './map/keyboardLift'
import LeafletMap, { type LeafletMapHandle } from './map/LeafletMap'
import { groupSites, MAP_ITEM_ATTRIBUTE, stackKey } from './map/mapGroups'
import { mapMarkers, type MapView } from './map/mapMarkers'
import NewSitePanel from './map/NewSitePanel'
import SitePanel from './map/SitePanel'
import StackPanel from './map/StackPanel'
import { useCompass, type CompassNotice } from './map/useCompass'
import { usePosition } from './map/usePosition'
import { prefersMotion } from './motion'
import ProjectHeader from './ProjectHeader'

// The map of one project, the app's main screen (decision M1-c of slice F4-1). Reads the
// project's merged view, like the Lista. Its writes, still the only writes ui has besides
// local.rememberProject (the rule of slice F2d-2): commands.createBaitSite, from the New site
// panel (slice F5-1); and from the site panel (slice F5-2a), commands.voidEvent and
// commands.recordEvent for an identification (the full history), and local.retry and
// local.discard (a site's rejection). The bottom bar is not part of it: App puts it under the
// screens that have it. While it is open (and the page is visible) it watches the device's
// position, kept in memory only (slice F4-3), and, while the compass is on and allowed, the
// device's heading (slices F4-5 and F5-1). Tapping a site opens its panel over the map (slice
// F4-7), where everything about the site happens, its full history (slice F5-2a) and the form
// that records an event (slice F5-2b) included; the open site is App's state. While the form is
// open the panel stays: a press on the map does not close it, and tapping another site or a
// stack only says to save or cancel first (BB2-b). Either panel, the site's or a stack's, pans
// the map when it covers what was tapped (Y7, Y7-b); a site opened from the Lista is brought
// into the middle of the map instead (AA5). When motion is allowed, either panel rises from the
// map's bottom edge when it opens with no other panel on the map, and slides back down when it
// closes with the map still on screen; switching panels stays instant (slice F5-4). New site is
// a mode of this map
// (decision C3-b of slice F5-1): a fixed crosshair, the user drags the map under it, and a
// panel at the bottom saves the point under the crosshair; sites are shown but cannot be
// tapped meanwhile.

/** How long a notice stays (decisions U6-b of slice F4-3 and W7 of slice F4-5). */
const NOTICE_MS = 6000

/** One notice at a time, in the same spot; a new one replaces the one shown. */
type MapNotice = 'locationBlocked' | 'finishRecord' | CompassNotice

/**
 * The New site panel at rest (date closed, no alert), from the mockup: its bottom offset and
 * its height. The same values as .new-site-panel's bottom and --aim-panel-height in styles.css.
 */
const AIM_PANEL_BOTTOM_PX = 22
const AIM_PANEL_HEIGHT_PX = 281
/** The crosshair starts on the user's position at this zoom (slice F5-1). */
const AIM_ZOOM = 18
/**
 * A site opened from the Lista is shown at least this close (decision AA5 of slice F5-2a; 18 since
 * decision CC2, the map's maximum, where the scale reads 50 m).
 */
const FROM_LIST_MIN_ZOOM = 18
/**
 * A notice while the site panel's form is open sits this far under the header card (BB2-b of
 * slice F5-2b). The name is from slice F5-2a, when the full history started there too.
 */
const HISTORY_GAP_PX = 12

/**
 * Where the crosshair is, in the map screen's pixels: halfway across, and in the middle of the
 * strip between the header card's bottom and the New site panel's resting top (the 12 px
 * margins on both sides cancel). From the panel's resting height, never its current box: it
 * rises with the keyboard and grows when the date opens, and the crosshair must not move.
 */
function aimPoint(main: HTMLElement, header: HTMLElement): { x: number; y: number } {
  return {
    x: main.clientWidth / 2,
    y: (header.offsetTop + header.offsetHeight + (main.clientHeight - AIM_PANEL_BOTTOM_PX - AIM_PANEL_HEIGHT_PX)) / 2,
  }
}

/** A target inside the Leaflet map itself, not the header card, a button or a panel over it. */
function onTheMap(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false
  const element = target instanceof Element ? target : target.parentElement
  return element !== null && element.closest('.leaflet-map') !== null
}

/**
 * What the header card and a panel cover of the map, from the layout (LL7 of slice F5-4): the
 * header's bottom and the panel's resting top, in the map screen's pixels. Not their boxes: a
 * rising panel's box is still below its resting place when the map is told what it covers, and
 * the open site would be left behind it. Both are positioned in the map screen, their
 * offsetParent.
 */
function coveredInsets(main: HTMLElement, header: HTMLElement, panel: HTMLElement): { top: number; bottom: number } {
  return { top: header.offsetTop + header.offsetHeight, bottom: main.clientHeight - panel.offsetTop }
}

/** One of the map's two panels, with what it shows (slice F5-4). */
type MapPanel =
  | { readonly kind: 'site'; readonly id: string; readonly site: BaitSiteView }
  | { readonly kind: 'stack'; readonly id: string; readonly key: string; readonly sites: readonly BaitSiteView[] }

/**
 * The map panels' motion (slice F5-4), adjusted while rendering from the panel on the map.
 * shown: the panel at the last render, null: none. generation: grows on every open with no panel
 * on the map, and is in the panels' keys, so the same site opened again while its panel slides
 * down is a new panel (LL4). rise: the panel just opened mounts below and rises (LL1). leaving:
 * the panel sliding down (LL2), with the generation of its key.
 */
interface PanelMotion {
  readonly shown: MapPanel | null
  readonly generation: number
  readonly rise: boolean
  readonly leaving: { readonly panel: MapPanel; readonly generation: number } | null
}

/** The panel's data, by reference: a change means a new view to render, not another panel. */
function panelData(panel: MapPanel | null): unknown {
  return panel === null ? null : panel.kind === 'site' ? panel.site : panel.sites
}

const NOTICE_TEXT = {
  locationBlocked: ptBR.map.locationBlocked,
  finishRecord: ptBR.map.finishRecord,
  compassDenied: ptBR.map.compassDenied,
  compassMissing: ptBR.map.compassMissing,
  compassLandscape: ptBR.map.compassLandscape,
} satisfies Record<MapNotice, string>

export interface MapScreenProps {
  /** From the local session's per-project cache: the same object while the session lasts. */
  view: Observable<ProjectView>
  /** Thunderforest API key, from main.tsx through App. */
  tileApiKey: string
  /** Where the user left this project's map while the app was open; null fits every site. */
  savedView: MapView | null
  onViewChange: (view: MapView) => void
  /** The site whose panel is open on this map, kept by App (decision Y8 of slice F4-7); null: none. */
  openSiteId: string | null
  /** Opens (an id) or closes (null) the site panel. */
  onOpenSiteChange: (baitSiteId: string | null) => void
  /**
   * The open site was opened from the Lista (decision AA5 of slice F5-2a) and not shown yet: the
   * map brings it into the middle instead of revealing it, and does not jump to the position.
   */
  openSiteFromList: boolean
  /** The site opened from the Lista was brought into view: App forgets where it came from. */
  onOpenSiteShown: () => void
  /** Watched while this screen is mounted and the page is visible. */
  geolocation: GeolocationPort
  /** Listened to while the compass is on and allowed, this screen is mounted, the page visible and the screen in portrait. */
  heading: HeadingPort
  /** One per run of the app, created by App (decision Z3 of slice F5-1). */
  compassPermission: CompassPermission
  /** Kept by App in memory: back to the map in the same run, it is still on. On at start (Z2). */
  compassOn: boolean
  onCompassChange: (on: boolean) => void
  /** The compass button was tapped in this run: only then the compass's notices (Z5). */
  compassTapped: boolean
  onCompassTapped: () => void
  /** The New site mode of this map, kept by App (decision C3-b of slice F5-1); null: closed. */
  newSite: { readonly suggestedName: string } | null
  /** Closes the mode: the X, Escape, or the site saved. */
  onNewSiteClose: () => void
  /** createBaitSite from the New site panel; voidEvent and recordEvent from the site panel (its history and its form). */
  commands: Pick<LocalCommands, 'createBaitSite' | 'recordEvent' | 'voidEvent'>
  /** A site's rejection, fixed from the site panel. */
  local: Pick<LocalSession, 'retry' | 'discard'>
}

/** The New site mode's icon in the header card. Decorative: the hint is next to it. */
function AimIcon() {
  return (
    <svg className="map-header__aim-icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="8" fill="none" stroke="var(--color-text)" strokeWidth="2" />
      <path d="M14 1.5v6M14 20.5v6M1.5 14h6M20.5 14h6" stroke="var(--color-text)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="14" cy="14" r="3" fill="var(--color-honey)" stroke="var(--color-text)" strokeWidth="1.5" />
    </svg>
  )
}

/** The New site crosshair over the map. White under the dark lines: it reads on the light Landscape. */
function AimCrosshair() {
  return (
    <svg width="80" height="80" viewBox="0 0 80 80">
      <circle cx="40" cy="40" r="22" fill="none" stroke="#fff" strokeWidth="5" />
      <circle cx="40" cy="40" r="22" fill="none" stroke="var(--color-text)" strokeWidth="2" strokeDasharray="5 4" />
      <path d="M40 4v20M40 56v20M4 40h20M56 40h20" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
      <path d="M40 4v20M40 56v20M4 40h20M56 40h20" stroke="var(--color-text)" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="40" cy="40" r="7" fill="var(--color-honey)" stroke="var(--color-text)" strokeWidth="2.5" />
    </svg>
  )
}

/** The design's crosshair. Decorative: the button has the name. */
function Crosshair() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  )
}

type ProjectMapProps = Omit<MapScreenProps, 'view'> & {
  project: ProjectListEntry
  baitSites: readonly BaitSiteView[]
  species: readonly LocalSpecies[]
}

function ProjectMap({
  project,
  baitSites,
  species,
  tileApiKey,
  savedView,
  geolocation,
  heading,
  compassPermission,
  compassOn,
  onCompassChange,
  compassTapped,
  onCompassTapped,
  newSite,
  onNewSiteClose,
  commands,
  local,
  onViewChange,
  openSiteId,
  onOpenSiteChange,
  openSiteFromList,
  onOpenSiteShown,
}: ProjectMapProps) {
  // Same arrays while the sites do not change: the map then has nothing to synchronise, and
  // the grouping runs only when the sites change, never on a zoom or a pan (slice F4-6).
  const { markers, stacks } = useMemo(() => groupSites(mapMarkers(baitSites)), [baitSites])
  const position = usePosition(geolocation)
  // The same object until the next usable reading: the map moves the dot only then.
  const reading = position.status === 'located' ? position.reading : null
  const mapRef = useRef<LeafletMapHandle>(null)
  const mainRef = useRef<HTMLElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  // The New site mode (slice F5-1): while it is open, the crosshair, the panel, and sites that
  // cannot be tapped.
  const aiming = newSite !== null

  // The map opens on the position (decision U5-b of slice F4-3; at zoom 18 since CC2): once per mount, on the first
  // reading, only if the map started with no saved view and the user has not moved it yet.
  // savedView as it was when the map was created: App saves every later move, the jump's too,
  // so coming back to this map later keeps that view and never jumps. Never when the map was
  // opened from the Lista (AA5 of slice F5-2a): the site is what the user asked to see, and
  // the position may be far from it.
  const [startedWithoutView] = useState(savedView === null)
  const [openedFromList] = useState(openSiteFromList)
  const firstReadingSeen = useRef(false)
  // While aiming, the crosshair's own start (below) takes that reading instead.
  useEffect(() => {
    if (reading === null || firstReadingSeen.current) return
    firstReadingSeen.current = true
    const map = mapRef.current
    if (aiming || !startedWithoutView || openedFromList || map === null || map.touchedByUser()) return
    map.centerOn(reading.latitude, reading.longitude)
  }, [reading, startedWithoutView, openedFromList, aiming])

  // Where a notice goes while the site panel's form is open (BB2-b of slice F5-2b): just under
  // the header card, in this screen's pixels, measured when the map opens and on every window
  // resize. A layout effect: measured before the first paint. Only the notice's place now: the
  // full history has the site panel's one height since slice F5-2c (EE3), and the name is from
  // when it started here.
  const [historyTop, setHistoryTop] = useState<number | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const header = headerRef.current
      if (header !== null) setHistoryTop(header.offsetTop + header.offsetHeight + HISTORY_GAP_PX)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  // The crosshair's place, measured when the mode opens and on every window resize; kept in
  // state so the crosshair renders there. A layout effect: measured before the first paint.
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    if (!aiming) return
    const measure = () => {
      const main = mainRef.current
      const header = headerRef.current
      if (main !== null && header !== null) setAim(aimPoint(main, header))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [aiming])

  // The mode starts with the user's position under the crosshair, at zoom 18: at once when it
  // is known, else on the first reading after the mode opened, unless the user pressed,
  // scrolled or used a key on the map meanwhile (they are aiming by hand). Denied or
  // unsupported: no reading ever comes, and the map stays where it was.
  const aimWaiting = useRef(false)
  const wasAiming = useRef(false)
  const mapUsedWhileAiming = useRef(false)
  useEffect(() => {
    if (!aiming) {
      wasAiming.current = false
      aimWaiting.current = false
      return
    }
    if (!wasAiming.current) {
      wasAiming.current = true
      aimWaiting.current = true
      mapUsedWhileAiming.current = false
    }
    if (!aimWaiting.current || reading === null) return
    aimWaiting.current = false
    const main = mainRef.current
    const header = headerRef.current
    if (mapUsedWhileAiming.current || main === null || header === null) return
    const point = aimPoint(main, header)
    mapRef.current?.placeAt(reading.latitude, reading.longitude, AIM_ZOOM, point.x, point.y)
  }, [aiming, reading])

  // The site panel's form (slice F5-2b): open while the panel says so (onRecordingChange) and
  // it is still that site's panel. Cleared whenever the shown site changes (below), so another
  // site, or the same one removed by a sync and opened again, starts without it; and whenever
  // the shown site cannot record (canRecord), because the panel then closes its form by itself
  // (DD1) without telling: cleared, not only ignored, so a rejection resolved later, with the
  // panel compact, does not count the form as open again.
  const [recordingSiteId, setRecordingSiteId] = useState<string | null>(null)

  // The open site's panel (slice F4-7): the site among the current ones. Its element on the map
  // is its marker, or the stack it is in. One panel at a time: opening either closes the other.
  // While aiming, none (App closes it when the mode opens; this keeps it closed).
  const foundSite = openSiteId === null ? undefined : baitSites.find((candidate) => candidate.id === openSiteId)
  const openSite = aiming ? undefined : foundSite
  const shownSiteId = openSite?.id ?? null
  // Adjusted while rendering, like the landscape notice below, not in an effect.
  const [seenShownSiteId, setSeenShownSiteId] = useState(shownSiteId)
  if (seenShownSiteId !== shownSiteId) {
    setSeenShownSiteId(shownSiteId)
    setRecordingSiteId(null)
  }
  if (recordingSiteId !== null && openSite !== undefined && !canRecord(openSite, project)) setRecordingSiteId(null)
  const recording = shownSiteId !== null && recordingSiteId === shownSiteId

  // The iOS keyboard (slice F5-1): iOS does not shrink the page when it opens, the visual
  // viewport does. While aiming, the panel, the centre button, a notice and Leaflet's bottom
  // controls rise by --keyboard-lift (styles.css); the map and the crosshair never move. Set
  // on the element, not in React state: it changes on every frame of the keyboard's animation.
  // Also while the site panel's form is open (BB4 of slice F5-2b; that the iOS select wheel and
  // date picker shrink the visual viewport like the keyboard is still to be checked on the
  // iPhone: if they do not, the lift stays 0): the panel and Leaflet's bottom controls rise.
  const lifted = aiming || recording
  useEffect(() => {
    const main = mainRef.current
    const viewport = window.visualViewport ?? null
    if (!lifted || main === null || viewport === null) return
    const apply = () => {
      const lift = keyboardLift(main.getBoundingClientRect().bottom, viewport.offsetTop + viewport.height)
      main.style.setProperty('--keyboard-lift', `${lift}px`)
    }
    apply()
    viewport.addEventListener('resize', apply)
    viewport.addEventListener('scroll', apply)
    return () => {
      viewport.removeEventListener('resize', apply)
      viewport.removeEventListener('scroll', apply)
      main.style.removeProperty('--keyboard-lift')
    }
  }, [lifted])

  // The notices: "location blocked" only after a tap on the centre button, the compass ones
  // from the compass. Each for 6 s or until the next press on the screen outside the centre
  // and compass buttons (their clicks decide), and each shown again from 0.
  const [notice, setNotice] = useState<MapNotice | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const centerButton = useRef<HTMLButtonElement>(null)
  const compassButton = useRef<HTMLButtonElement>(null)
  const clearNoticeTimer = () => {
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
    noticeTimer.current = null
  }
  useEffect(() => clearNoticeTimer, [])

  function showNotice(next: MapNotice) {
    clearNoticeTimer()
    setNotice(next)
    noticeTimer.current = setTimeout(() => {
      noticeTimer.current = null
      setNotice(null)
    }, NOTICE_MS)
  }

  const compass = useCompass({
    heading,
    permission: compassPermission,
    on: compassOn,
    onChange: onCompassChange,
    tapped: compassTapped,
    onTapped: onCompassTapped,
    onNotice: showNotice,
    declinationAt: (latitude, longitude) => declinationDeg(latitude, longitude, new Date()),
    center: () => mapRef.current?.center() ?? null,
  })

  // Back to portrait: "Gire o celular…" goes at once (W11); any other notice stays. Adjusted
  // while rendering (like App's navigation), not in an effect. Its timer is left to run out:
  // it only hides what is already hidden, and the next showNotice clears it first.
  const { landscape } = compass
  const [seenLandscape, setSeenLandscape] = useState(landscape)
  if (seenLandscape !== landscape) {
    setSeenLandscape(landscape)
    if (!landscape && notice === 'compassLandscape') setNotice(null)
  }

  // The open stack's panel (slice F4-6): its members' ids, in memory only; leaving the map
  // closes it. Its rows are the sites among the current ones, in the view's order.
  const [openIds, setOpenIds] = useState<readonly string[] | null>(null)
  // The same array while neither changes: the panel's motion below compares it by reference.
  const openSites = useMemo(
    () => (openIds === null ? [] : baitSites.filter((site) => openIds.includes(site.id))),
    [openIds, baitSites],
  )
  const openKey = openIds === null ? null : stackKey(openIds)
  const panelRef = useRef<HTMLElement>(null)
  // A sync left fewer than two of them, or the New site mode opened: the panel closes.
  // Adjusted while rendering, like the landscape notice above, not in an effect.
  if (openIds !== null && (aiming || openSites.length < 2)) setOpenIds(null)

  const openSiteKey =
    openSite === undefined
      ? null
      : markers.some((marker) => marker.id === openSite.id)
        ? openSite.id
        : (stacks.find((stack) => stack.ids.includes(openSite.id))?.key ?? null)
  const sitePanelRef = useRef<HTMLElement>(null)
  const shownStackKey = openKey !== null && openSites.length >= 2 ? openKey : null

  // The panels' motion (slice F5-4), adjusted while rendering, like the stack's close above: on
  // every change of the panel on the map, whatever caused it (a handler here, App's open site, a
  // sync, the New site mode). From no panel: a new generation, rising when motion is allowed
  // (LL1), and the one sliding down goes at once (LL4). From one panel to another: at rest at
  // once, the old one gone (LL3). From a panel to none: it slides down, unless motion is not
  // allowed or the New site mode opened (LL5). Mounted with a panel open: at rest (LL1).
  const panelNow: MapPanel | null =
    openSite !== undefined
      ? { kind: 'site', id: `site:${openSite.id}`, site: openSite }
      : shownStackKey !== null
        ? { kind: 'stack', id: `stack:${shownStackKey}`, key: shownStackKey, sites: openSites }
        : null
  const [panelMotion, setPanelMotion] = useState<PanelMotion>({ shown: panelNow, generation: 0, rise: false, leaving: null })
  const { shown: panelSeen } = panelMotion
  if (
    panelSeen?.id !== panelNow?.id ||
    panelData(panelSeen) !== panelData(panelNow) ||
    (aiming && panelMotion.leaving !== null)
  ) {
    let next: PanelMotion = { ...panelMotion, shown: panelNow }
    if (panelNow !== null && panelSeen === null) {
      next = { shown: panelNow, generation: panelMotion.generation + 1, rise: prefersMotion(), leaving: null }
    } else if (panelNow !== null && panelSeen !== null && panelSeen.id !== panelNow.id) {
      next = { ...next, rise: false, leaving: null }
    } else if (panelNow === null && panelSeen !== null) {
      next = {
        ...next,
        leaving: !aiming && prefersMotion() ? { panel: panelSeen, generation: panelMotion.generation } : null,
      }
    }
    if (aiming) next = { ...next, leaving: null }
    setPanelMotion(next)
  }
  const leaving = panelMotion.leaving
  const leavingSite = leaving?.panel.kind === 'site' ? leaving.panel.site : null
  const leavingStack = leaving?.panel.kind === 'stack' ? leaving.panel : null
  /** The leaving panel has slid down (or the fallback ran): unmounted, unless another took its place. */
  function finishLeaving() {
    setPanelMotion((current) => (current.leaving === leaving ? { ...current, leaving: null } : current))
  }

  // A sync removed the open site: no open panel (its last view slides down, LL2 of slice F5-4),
  // and App forgets it. In an effect, not while
  // rendering: the open site is App's state, and a component must not update another one
  // while rendering.
  useEffect(() => {
    if (openSiteId !== null && foundSite === undefined) onOpenSiteChange(null)
  }, [openSiteId, foundSite, onOpenSiteChange])

  // Whether the open site came from the Lista, read by the effect below without being one of
  // its dependencies: App clears it once the site is shown, and that must not pan again.
  // Updated in an effect declared before that one, so it always reads this render's values.
  const fromList = useRef({ openSiteFromList, onOpenSiteShown })
  useEffect(() => {
    fromList.current = { openSiteFromList, onOpenSiteShown }
  })

  // The panel opened, switched site, or was there on mount: if it covers its
  // site, the map pans just enough to show it between the header card and the panel (Y7). A site
  // opened from the Lista is brought into the middle of that strip instead, at zoom 18 at least
  // (AA5 of slice F5-2a; 18 since CC2), once. On the shown site, not the panel's mode: opening the full
  // history or the form does not pan again. A passive effect, not a layout one: on mount, LeafletMap creates
  // the map and draws its items in its own passive effects, which run before this one (children
  // first), but after every layout effect, where the item would not be on the map yet. Measured by
  // layout (coveredInsets, LL7 of slice F5-4): this runs after the paint, with a rising panel
  // still below its place.
  useEffect(() => {
    if (shownSiteId === null || openSiteKey === null) return
    const main = mainRef.current
    const header = headerRef.current
    const panel = sitePanelRef.current
    if (main === null || header === null || panel === null) return
    const insets = coveredInsets(main, header, panel)
    if (fromList.current.openSiteFromList) {
      mapRef.current?.bringIntoView(openSiteKey, insets, FROM_LIST_MIN_ZOOM)
      fromList.current.onOpenSiteShown()
      return
    }
    mapRef.current?.reveal(openSiteKey, insets)
  }, [shownSiteId, openSiteKey])

  // The stack panel does the same for its stack (decision Y7-b), when it opens and when it
  // switches to another stack; nothing when it closes. On its shown key, so a re-render with
  // the same stack open does not pan again. A passive effect, measured by layout, for the same
  // reasons as above.
  useEffect(() => {
    if (shownStackKey === null) return
    const main = mainRef.current
    const header = headerRef.current
    const panel = panelRef.current
    if (main === null || header === null || panel === null) return
    mapRef.current?.reveal(shownStackKey, coveredInsets(main, header, panel))
  }, [shownStackKey])

  function handleSelectSite(id: string) {
    // While aiming, sites cannot be tapped (LeafletMap already ignores them).
    if (aiming) return
    // While the form is open, nothing switches or closes: the user is told why (BB2-b).
    if (recording) {
      showNotice('finishRecord')
      return
    }
    // The open site again closes its panel; another site switches to it.
    setOpenIds(null)
    onOpenSiteChange(id === openSiteId ? null : id)
  }

  function handleSelectStack(ids: readonly string[]) {
    if (aiming) return
    if (recording) {
      showNotice('finishRecord')
      return
    }
    // The open stack again closes it; another stack switches to it.
    const next = openKey !== null && openKey === stackKey(ids) ? null : ids
    setOpenIds(next)
    if (next !== null && openSiteId !== null) onOpenSiteChange(null)
  }

  /** A stack row: that site's panel replaces the stack's. */
  function handleStackRow(baitSiteId: string) {
    setOpenIds(null)
    onOpenSiteChange(baitSiteId)
  }

  /** The X and Escape: focus back to the stack, if it is still on the map. */
  function closePanel() {
    setOpenIds(null)
    if (openKey !== null) mapRef.current?.focusItem(openKey)
  }

  /** The site panel's X and Escape: focus back to its marker, or the stack it is in. */
  function closeSitePanel() {
    onOpenSiteChange(null)
    if (openSiteKey !== null) mapRef.current?.focusItem(openSiteKey)
  }

  // Capture: Leaflet may stop a press from bubbling, never from being captured.
  function handlePointerDownCapture(event: PointerEvent) {
    const target = event.target
    // While aiming, a press on the map is how the user aims: no panel is open to close, and it
    // stops the crosshair from jumping to a position that comes later.
    if (aiming) noteAimingUse(target)
    // A press outside the open panel closes it, unless it is on a map item (a site or a
    // stack): that one is left to the item's click, which closes the panel (the same item),
    // switches (another one) or opens the other kind of panel. Never while the site panel's
    // form is open (AA6): the press only drags or zooms the map.
    if ((openIds !== null || openSite !== undefined) && !recording && target instanceof Node) {
      const element = target instanceof Element ? target : target.parentElement
      const onItem = element !== null && element.closest(`[${MAP_ITEM_ATTRIBUTE}]`) !== null
      if (!onItem && openIds !== null && panelRef.current?.contains(target) !== true) setOpenIds(null)
      if (!onItem && openSite !== undefined && sitePanelRef.current?.contains(target) !== true) onOpenSiteChange(null)
    }
    if (notice === null) return
    if (target instanceof Node) {
      for (const button of [centerButton.current, compassButton.current]) {
        if (button !== null && button.contains(target)) return
      }
    }
    clearNoticeTimer()
    setNotice(null)
  }

  /** A press, wheel or key on the map itself while aiming. */
  function noteAimingUse(target: EventTarget | null) {
    if (onTheMap(target)) mapUsedWhileAiming.current = true
  }

  // Z3 (ii): a tap anywhere on the screen asks for the compass while it is on and the
  // permission unknown. Both touchend and click: which one Safari counts as a gesture is not
  // checked yet. Not on the compass button: its own click decides (asking here, then that click
  // turning it off, would be wrong).
  function handleTapCapture(event: SyntheticEvent) {
    const target = event.target
    if (target instanceof Node && compassButton.current?.contains(target) === true) return
    compass.askOnTap()
  }

  function handleCenter() {
    switch (position.status) {
      case 'located':
        // While aiming, the crosshair goes to the user, not the map's centre.
        if (aiming) {
          if (aim !== null) {
            mapRef.current?.placeAt(position.reading.latitude, position.reading.longitude, AIM_ZOOM, aim.x, aim.y)
          }
          return
        }
        mapRef.current?.centerOn(position.reading.latitude, position.reading.longitude)
        return
      case 'denied':
        // A web app cannot open the iPhone's Settings: the warning says where to go.
        showNotice('locationBlocked')
        return
      case 'searching':
      case 'unsupported':
        return
    }
  }

  return (
    <main
      ref={mainRef}
      className={`map-screen${aiming ? ' map-screen--aiming' : ''}${recording ? ' map-screen--recording' : ''}`}
      onPointerDownCapture={handlePointerDownCapture}
      onWheelCapture={(event) => {
        if (aiming) noteAimingUse(event.target)
      }}
      onKeyDownCapture={(event) => {
        if (aiming) noteAimingUse(event.target)
      }}
      onTouchEndCapture={handleTapCapture}
      onClickCapture={handleTapCapture}
    >
      <LeafletMap
        ref={mapRef}
        markers={markers}
        stacks={stacks}
        openStack={openKey}
        openSite={openSite === undefined ? null : openSite.id}
        tileApiKey={tileApiKey}
        startView={savedView}
        onSelect={handleSelectSite}
        onSelectStack={handleSelectStack}
        itemsInteractive={!aiming}
        onViewChange={onViewChange}
        position={reading}
        heading={compass.source}
      />
      {/* Before the header in the page: the header, the buttons and the panel draw over it. */}
      {aiming && aim !== null && (
        <div className="map-aim" style={{ left: aim.x, top: aim.y }} aria-hidden="true">
          <AimCrosshair />
        </div>
      )}
      {/* The Lista's header card too (ProjectHeader, decision II1 of slice F5-3b), its h1 the
          project line; the element stays here, measured for the crosshair and the history's top.
          In the New site mode: the hint, and no h1. */}
      <header ref={headerRef} className={aiming ? 'app-header map-header map-header--aiming' : 'app-header map-header'}>
        {aiming ? (
          <>
            <AimIcon />
            <p role="status" className="map-header__hint">
              {ptBR.map.aimHint}
            </p>
          </>
        ) : (
          <ProjectHeader projectName={project.name} siteCount={baitSites.length} />
        )}
      </header>
      <CompassButton
        buttonRef={compassButton}
        on={compassOn}
        landscape={landscape}
        onToggle={compass.toggle}
      />
      {!aiming && baitSites.length === 0 && <p className="map-empty">{ptBR.map.empty}</p>}
      {/* No GPS on this device: no button at all. */}
      {position.status !== 'unsupported' && (
        <button
          ref={centerButton}
          type="button"
          className="map-center"
          disabled={position.status === 'searching'}
          aria-label={position.status === 'searching' ? ptBR.map.centerSearching : ptBR.map.center}
          onClick={handleCenter}
        >
          <Crosshair />
        </button>
      )}
      {/* Over the centre button and the scale while open; a notice, later, still above it.
          Keyed by the stack and the generation: another stack is a new panel, and its title gets
          the focus. Sliding down (slice F5-4), the same instance with its last sites, no ref. */}
      {shownStackKey !== null ? (
        <StackPanel
          key={`${shownStackKey}#${panelMotion.generation}`}
          panelRef={panelRef}
          sites={openSites}
          onOpenSite={handleStackRow}
          onClose={closePanel}
          rise={panelMotion.rise}
        />
      ) : (
        leavingStack !== null &&
        leaving !== null && (
          <StackPanel
            key={`${leavingStack.key}#${leaving.generation}`}
            sites={leavingStack.sites}
            onOpenSite={handleStackRow}
            onClose={closePanel}
            closing
            onClosed={finishLeaving}
          />
        )
      )}
      {/* The same place as the stack panel; never both. Keyed by the site and the generation:
          another site is a new panel, compact, and its title gets the focus. Sliding down (slice
          F5-4), the same instance as it was, the full history included, with its last view. */}
      {openSite !== undefined ? (
        <SitePanel
          key={`${openSite.id}#${panelMotion.generation}`}
          panelRef={sitePanelRef}
          projectId={project.id}
          site={openSite}
          project={project}
          species={species}
          local={local}
          commands={commands}
          onClose={closeSitePanel}
          onRecordingChange={(on) => setRecordingSiteId(on ? openSite.id : null)}
          rise={panelMotion.rise}
        />
      ) : (
        leavingSite !== null &&
        leaving !== null && (
          <SitePanel
            key={`${leavingSite.id}#${leaving.generation}`}
            projectId={project.id}
            site={leavingSite}
            project={project}
            species={species}
            local={local}
            commands={commands}
            onClose={closeSitePanel}
            onRecordingChange={() => {}}
            closing
            onClosed={finishLeaving}
          />
        )
      )}
      {newSite !== null && (
        <NewSitePanel
          projectId={project.id}
          suggestedName={newSite.suggestedName}
          commands={commands}
          pointAt={() => (aim === null ? null : (mapRef.current?.pointAt(aim.x, aim.y) ?? null))}
          onClose={onNewSiteClose}
          onSaved={onNewSiteClose}
        />
      )}
      {/* While the form is open it covers the notice's usual place: the notice goes to the top,
          just under the header card (BB2-b). */}
      {notice !== null && (
        <p
          role="status"
          className={recording ? 'map-notice map-notice--top' : 'map-notice'}
          style={recording && historyTop !== null ? { top: historyTop } : undefined}
        >
          {NOTICE_TEXT[notice]}
        </p>
      )}
    </main>
  )
}

function MapScreen({ view, ...rest }: MapScreenProps) {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)

  switch (snapshot.status) {
    case 'loading':
      return (
        <main>
          <p>{ptBR.sites.loading}</p>
        </main>
      )
    case 'ready': {
      const { project, baitSites, species } = snapshot.value
      if (project === null) {
        return (
          <main>
            <h1>{ptBR.sites.projectNotFound}</h1>
          </main>
        )
      }
      // The map is created only now, with the sites already known: its starting view fits them.
      return <ProjectMap project={project} baitSites={baitSites} species={species} {...rest} />
    }
  }
}

export default MapScreen
