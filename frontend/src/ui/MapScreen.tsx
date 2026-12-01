import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import type { RecordableType } from '../core/baitSiteRules'
import type { BaitSiteView, ProjectListEntry, ProjectView } from '../core/localMerge'
import type { LocalSpecies, Observable } from '../core/localStore'
import type { GeolocationPort, HeadingPort } from '../core/ports'
import { ptBR } from './i18n/pt-BR'
import CompassButton from './map/CompassButton'
import { declinationDeg } from './map/declination'
import LeafletMap, { type LeafletMapHandle } from './map/LeafletMap'
import { groupSites, MAP_ITEM_ATTRIBUTE, stackKey } from './map/mapGroups'
import { mapMarkers, type MapView } from './map/mapMarkers'
import SitePanel from './map/SitePanel'
import StackPanel from './map/StackPanel'
import { useCompass, type CompassNotice } from './map/useCompass'
import { usePosition } from './map/usePosition'

// The map of one project, the app's main screen (decision M1-c of slice F4-1). Reads only the
// project's merged view, like the Project screen; it writes nothing. The bottom bar is not
// part of it: App puts it under the screens that have it. While it is open (and the page is
// visible) it watches the device's position, kept in memory only (slice F4-3), and, while the
// compass is on, the device's heading (slice F4-5). Tapping a site opens its panel over the
// map (slice F4-7); the open site is App's state, so it survives a trip to Record or Site.
// Either panel, the site's or a stack's, pans the map when it covers what was tapped (Y7, Y7-b).

/** How long a notice stays (decisions U6-b of slice F4-3 and W7 of slice F4-5). */
const NOTICE_MS = 6000

/** One notice at a time, in the same spot; a new one replaces the one shown. */
type MapNotice = 'locationBlocked' | CompassNotice

const NOTICE_TEXT = {
  locationBlocked: ptBR.map.locationBlocked,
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
  /** A type button of the site panel: the Record screen, coming back to this map. */
  onRecord: (baitSiteId: string, type: RecordableType) => void
  /** "Ver histórico completo": the Site screen, coming back to this map. */
  onOpenHistory: (baitSiteId: string) => void
  /** Watched while this screen is mounted and the page is visible. */
  geolocation: GeolocationPort
  /** Listened to while the compass is on, this screen is mounted, the page visible and the screen in portrait. */
  heading: HeadingPort
  /** Kept by App in memory: back to the map in the same run, it is still on. */
  compassOn: boolean
  onCompassChange: (on: boolean) => void
}

/** The design's logo: a honey hexagon with a location pin. Decorative: "MarkCamp" is next to it. */
function Logo() {
  return (
    <svg className="map-header__logo" viewBox="0 0 36 36" width="38" height="38" aria-hidden="true">
      <polygon points="18,1 32.7,9.5 32.7,26.5 18,35 3.3,26.5 3.3,9.5" fill="var(--color-honey)" />
      <path
        d="M18 8.5a6.5 6.5 0 0 0-6.5 6.5c0 4.8 6.5 11.5 6.5 11.5s6.5-6.7 6.5-11.5A6.5 6.5 0 0 0 18 8.5z"
        fill="var(--color-text)"
      />
      <circle cx="18" cy="15" r="2.4" fill="var(--color-honey)" />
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
  compassOn,
  onCompassChange,
  onViewChange,
  openSiteId,
  onOpenSiteChange,
  onRecord,
  onOpenHistory,
}: ProjectMapProps) {
  // Same arrays while the sites do not change: the map then has nothing to synchronise, and
  // the grouping runs only when the sites change, never on a zoom or a pan (slice F4-6).
  const { markers, stacks } = useMemo(() => groupSites(mapMarkers(baitSites)), [baitSites])
  const position = usePosition(geolocation)
  // The same object until the next usable reading: the map moves the dot only then.
  const reading = position.status === 'located' ? position.reading : null
  const mapRef = useRef<LeafletMapHandle>(null)

  // The map opens on the position (decision U5-b of slice F4-3): once per mount, on the first
  // reading, only if the map started with no saved view and the user has not moved it yet.
  // savedView as it was when the map was created: App saves every later move, the jump's too,
  // so coming back to this map later keeps that view and never jumps.
  const [startedWithoutView] = useState(savedView === null)
  const firstReadingSeen = useRef(false)
  useEffect(() => {
    if (reading === null || firstReadingSeen.current) return
    firstReadingSeen.current = true
    const map = mapRef.current
    if (!startedWithoutView || map === null || map.touchedByUser()) return
    map.centerOn(reading.latitude, reading.longitude)
  }, [reading, startedWithoutView])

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
    on: compassOn,
    onChange: onCompassChange,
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
  const openSites = openIds === null ? [] : baitSites.filter((site) => openIds.includes(site.id))
  const openKey = openIds === null ? null : stackKey(openIds)
  const panelRef = useRef<HTMLElement>(null)
  // A sync left fewer than two of them: the panel closes. Adjusted while rendering, like the
  // landscape notice above, not in an effect.
  if (openIds !== null && openSites.length < 2) setOpenIds(null)

  // The open site's panel (slice F4-7): the site among the current ones. Its element on the map
  // is its marker, or the stack it is in. One panel at a time: opening either closes the other.
  const openSite = openSiteId === null ? undefined : baitSites.find((candidate) => candidate.id === openSiteId)
  const openSiteKey =
    openSite === undefined
      ? null
      : markers.some((marker) => marker.id === openSite.id)
        ? openSite.id
        : (stacks.find((stack) => stack.ids.includes(openSite.id))?.key ?? null)
  const sitePanelRef = useRef<HTMLElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const headerRef = useRef<HTMLElement>(null)

  // A sync removed the open site: no panel, and App forgets it. In an effect, not while
  // rendering: the open site is App's state, and a component must not update another one
  // while rendering.
  useEffect(() => {
    if (openSiteId !== null && openSite === undefined) onOpenSiteChange(null)
  }, [openSiteId, openSite, onOpenSiteChange])

  // The panel opened, switched site, or was there on mount (back from Record or Site): if it
  // covers its site, the map pans just enough to show it between the header card and the panel
  // (Y7). A passive effect, not a layout one: on mount, LeafletMap creates the map and draws
  // its items in its own passive effects, which run before this one (children first), but
  // after every layout effect, where the item would not be on the map yet.
  const shownSiteId = openSite?.id ?? null
  useEffect(() => {
    if (shownSiteId === null || openSiteKey === null) return
    const main = mainRef.current
    const header = headerRef.current
    const panel = sitePanelRef.current
    if (main === null || header === null || panel === null) return
    const box = main.getBoundingClientRect()
    mapRef.current?.reveal(openSiteKey, {
      top: header.getBoundingClientRect().bottom - box.top,
      bottom: box.bottom - panel.getBoundingClientRect().top,
    })
  }, [shownSiteId, openSiteKey])

  // The stack panel does the same for its stack (decision Y7-b), when it opens and when it
  // switches to another stack; nothing when it closes. On its shown key, so a re-render with
  // the same stack open does not pan again. A passive effect for the same reason as above.
  const shownStackKey = openKey !== null && openSites.length >= 2 ? openKey : null
  useEffect(() => {
    if (shownStackKey === null) return
    const main = mainRef.current
    const header = headerRef.current
    const panel = panelRef.current
    if (main === null || header === null || panel === null) return
    const box = main.getBoundingClientRect()
    mapRef.current?.reveal(shownStackKey, {
      top: header.getBoundingClientRect().bottom - box.top,
      bottom: box.bottom - panel.getBoundingClientRect().top,
    })
  }, [shownStackKey])

  function handleSelectSite(id: string) {
    // The open site again closes its panel; another site switches to it.
    setOpenIds(null)
    onOpenSiteChange(id === openSiteId ? null : id)
  }

  function handleSelectStack(ids: readonly string[]) {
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
    // A press outside the open panel closes it, unless it is on a map item (a site or a
    // stack): that one is left to the item's click, which closes the panel (the same item),
    // switches (another one) or opens the other kind of panel.
    if ((openIds !== null || openSite !== undefined) && target instanceof Node) {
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

  function handleCenter() {
    switch (position.status) {
      case 'located':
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
    <main ref={mainRef} className="map-screen" onPointerDownCapture={handlePointerDownCapture}>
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
        onViewChange={onViewChange}
        position={reading}
        heading={compass.source}
      />
      <header ref={headerRef} className="map-header">
        <Logo />
        <div className="map-header__text">
          <h1 className="map-header__title">{ptBR.appTitle}</h1>
          <p className="map-header__project">
            {project.name} · {ptBR.map.siteCount(baitSites.length)}
          </p>
        </div>
      </header>
      <CompassButton
        buttonRef={compassButton}
        on={compassOn}
        landscape={landscape}
        onToggle={compass.toggle}
      />
      {baitSites.length === 0 && <p className="map-empty">{ptBR.map.empty}</p>}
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
          Keyed by the stack: another stack is a new panel, and its title gets the focus. */}
      {openKey !== null && openSites.length >= 2 && (
        <StackPanel key={openKey} panelRef={panelRef} sites={openSites} onOpenSite={handleStackRow} onClose={closePanel} />
      )}
      {/* The same place as the stack panel; never both. Keyed by the site: another site is a
          new panel, and its title gets the focus. */}
      {openSite !== undefined && (
        <SitePanel
          key={openSite.id}
          panelRef={sitePanelRef}
          site={openSite}
          project={project}
          species={species}
          onClose={closeSitePanel}
          onRecord={(type) => onRecord(openSite.id, type)}
          onOpenHistory={() => onOpenHistory(openSite.id)}
        />
      )}
      {notice !== null && (
        <p role="status" className="map-notice">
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
