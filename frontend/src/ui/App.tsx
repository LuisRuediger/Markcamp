import { useState, useSyncExternalStore, type ReactNode } from 'react'
import type { RecordableType } from '../core/baitSiteRules'
import type { LocalCommands } from '../core/localCommands'
import type { LocalSession, LocalSessionSnapshot } from '../core/localSession'
import type { GeolocationPort, HeadingPort } from '../core/ports'
import type { SessionIdentitySource, SessionStore } from '../core/sessionStore'
import BottomNav, { type NavTab } from './BottomNav'
import HomeScreen from './HomeScreen'
import { ptBR } from './i18n/pt-BR'
import { createCompassPermission, type CompassPermission } from './map/compassPermission'
import type { MapView } from './map/mapMarkers'
import MapScreen from './MapScreen'
import NewProjectScreen from './NewProjectScreen'
import ProjectScreen from './ProjectScreen'
import RecordEventScreen from './RecordEventScreen'
import SettingsScreen from './SettingsScreen'
import SignInScreen from './SignInScreen'
import SiteScreen from './SiteScreen'
import { startScreen, type StartScreen } from './startScreen'

// Never getIdentity: the uid must not reach ui.
type AppStore = SessionStore & Pick<SessionIdentitySource, 'retryBackendCheck'>

interface AppProps {
  store: AppStore
  local: LocalSession
  commands: LocalCommands
  /** Read once per run in main.tsx (ADR 0008, decision 11). */
  installed: boolean
  /** Used by the Map screen only, which starts and stops its own watch (New site is a mode of it since slice F5-1). */
  geolocation: GeolocationPort
  /**
   * The compass, listened to by the Map screen only. Its permission is asked in the tap that
   * opens the map, or on the first tap on it (decision Z3 of slice F5-1), or when the map opens
   * with no tap (Z6 of slice F5-1b).
   */
  heading: HeadingPort
  /** Thunderforest API key (decision R3 of slice F4-1), passed down to the map only. */
  tileApiKey: string
  /** The build's commit hash (decision T4 of slice F4-2a), passed down to Ajustes only. */
  appVersion: string
}

/** The props under App: the compass permission is created once, in App. */
type InnerProps = Omit<AppProps, 'installed'> & { compassPermission: CompassPermission }

type ReadySnapshot = Extract<LocalSessionSnapshot, { readonly status: 'ready' }>

// Navigation (decisions J2 of slice F3, L2 of slice F3-3a, R6 and R7 of slice F4-1, T2 and T7
// of slice F4-2a): screens kept in memory, no router. Map, List, Projects and Settings have
// the bottom bar; Site and Record have "Voltar", which goes back to the screen they were
// opened from (`from`). Record keeps its site's `from`, so the Site screen it returns to still
// knows its own way back. New project opens only from Projects and goes back there. Record
// opened from the map's site panel goes back to the map (`back`, slice F4-7), where the panel
// reopens from `openSite`; opened from the Site screen, it goes back there. New site is not a
// screen but a mode of the map (decision C3-b of slice F5-1, `newSite`): the + on Mapa, Lista
// and Ajustes opens the current project's map in it, and closing or saving leaves the user on
// the map.
type SiteOrigin = 'map' | 'list'
type Screen =
  | { readonly kind: 'projects' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'newProject' }
  | { readonly kind: 'map'; readonly projectId: string }
  | { readonly kind: 'list'; readonly projectId: string }
  | { readonly kind: 'site'; readonly projectId: string; readonly baitSiteId: string; readonly from: SiteOrigin }
  | {
      readonly kind: 'record'
      readonly projectId: string
      readonly baitSiteId: string
      readonly type: RecordableType
      readonly from: SiteOrigin
      /** Where its "Voltar" and "Salvar" go: the Site screen, or the map with the panel open. */
      readonly back: 'site' | 'map'
    }

const PROJECTS: Screen = { kind: 'projects' }
const SETTINGS: Screen = { kind: 'settings' }
const NEW_PROJECT: Screen = { kind: 'newProject' }

/** The bar screen of a tab, for the current project. */
function tabScreen(tab: NavTab, projectId: string): Screen {
  switch (tab) {
    case 'projects':
      return PROJECTS
    case 'settings':
      return SETTINGS
    case 'map':
    case 'list':
      return { kind: tab, projectId }
  }
}

/** Everything navigation keeps in memory while the app is open, for one local session. */
interface Nav {
  readonly snapshot: ReadySnapshot
  readonly screen: Screen
  /** The project Mapa, Lista and + act on: the last one opened. null until one is. */
  readonly currentProjectId: string | null
  /**
   * The map's centre and zoom as the user left it, with the project it belongs to: reopening
   * that project's map restores it; another project's map starts from its sites. Memory only,
   * never stored on the device.
   */
  readonly mapView: { readonly projectId: string; readonly view: MapView } | null
  /**
   * The map's compass is on (decision Z2 of slice F5-1, which replaced W6's "off at start"):
   * kept when the user leaves the map and comes back. Memory only: reopening the app, or a new
   * session, starts with it on; turned off, it stays off until then.
   */
  readonly compassOn: boolean
  /**
   * The compass button was tapped in this run (decision Z5 of slice F5-1): only then do the
   * compass's notices show. Memory only.
   */
  readonly compassTapped: boolean
  /**
   * The New site mode of a project's map (decision C3-b of slice F5-1), with "Isca N" computed
   * once, when + was tapped. Memory only; any screen other than that project's map discards it.
   */
  readonly newSite: { readonly projectId: string; readonly suggestedName: string } | null
  /**
   * The site whose panel is open on its project's map (decision Y8 of slice F4-7), so coming
   * back from Record or Site reopens it. Memory only, like mapView; any screen other than that
   * project's map, Site or Record closes it.
   */
  readonly openSite: { readonly projectId: string; readonly baitSiteId: string } | null
}

/** Where a session opens, decided once per ready snapshot (slice F4-2b). Never a saved map view. */
function startNav(snapshot: ReadySnapshot, start: Exclude<StartScreen, { readonly kind: 'deciding' }>): Nav {
  const rest: Omit<Nav, 'snapshot' | 'screen' | 'currentProjectId'> = {
    mapView: null,
    compassOn: true,
    compassTapped: false,
    newSite: null,
    openSite: null,
  }
  switch (start.kind) {
    case 'projects':
      return { snapshot, screen: PROJECTS, currentProjectId: null, ...rest }
    case 'map':
      return { snapshot, screen: { kind: 'map', projectId: start.projectId }, currentProjectId: start.projectId, ...rest }
  }
}

/** A signed-in screen with no local data to show yet: a message, maybe an action, and sign-out. */
function LocalStatusScreen({ store, children }: { store: AppStore; children: ReactNode }) {
  return (
    <main>
      <h1>{ptBR.appTitle}</h1>
      {children}
      <button type="button" onClick={() => void store.signOut()}>
        {ptBR.home.signOut}
      </button>
    </main>
  )
}

type ReadyProps = InnerProps & { email: string | null; snapshot: ReadySnapshot }

function Ready({
  store,
  local,
  commands,
  geolocation,
  heading,
  compassPermission,
  tileApiKey,
  appVersion,
  email,
  snapshot,
}: ReadyProps) {
  const lastProjectId = useSyncExternalStore(snapshot.lastProjectId.subscribe, snapshot.lastProjectId.getSnapshot)
  const projects = useSyncExternalStore(snapshot.projects.subscribe, snapshot.projects.getSnapshot)
  const start = startScreen(lastProjectId, projects)

  // Navigation is kept with the snapshot it belongs to. A new ready snapshot (another
  // session) drops the previous one's screen, current project and saved map view, and opens
  // where its own database says (slice F4-2b): whoever signs in never lands on the previous
  // session's project. The start is decided once per snapshot: stored with setNav while
  // rendering (React's "adjust state while rendering"), so a later change of the list never
  // moves the user.
  const [nav, setNav] = useState<Nav | null>(null)
  let state = nav !== null && nav.snapshot === snapshot ? nav : null
  if (state === null && start.kind !== 'deciding') {
    state = startNav(snapshot, start)
    setNav(state)
  }
  if (state === null) {
    return (
      <LocalStatusScreen store={store}>
        <p>{ptBR.loading}</p>
      </LocalStatusScreen>
    )
  }
  const { screen, currentProjectId, compassOn } = state
  const openNewSite = state.newSite
  const update = (change: (current: Nav) => Partial<Omit<Nav, 'snapshot'>>) =>
    setNav((previous) => {
      // A handler of another session's screen changes nothing.
      if (previous === null || previous.snapshot !== snapshot) return previous
      return { ...previous, ...change(previous) }
    })
  // A screen of a project makes it the current one; Projects, Settings and New project
  // belong to no project and leave the current one as it was. A change of the current
  // project is remembered for the next start: here, not in the updater, which must stay pure
  // (StrictMode runs it twice). local.rememberProject is ui's only write outside the
  // localCommands commands, local.retry and local.discard; it never enters the queue.
  // The site panel stays open only through its project's map, Site and Record screens (Y8):
  // the bar, the +, Projetos, Ajustes, another project and New project close it. The New site
  // mode stays only on its project's map (C3-b): the bar's Mapa keeps it; Lista, Projetos,
  // Ajustes and another project discard it. `newSite` opens it, closing the site panel.
  const go = (next: Screen, newSite: Nav['newSite'] = null) => {
    if ('projectId' in next && next.projectId !== currentProjectId) void local.rememberProject(next.projectId)
    // Z3 (i): the tap that opens the map asks for the compass, inside the tap, before any
    // await. Called after an await (Record's Salvar), Safari answers "outside a gesture" and
    // nothing changes: the first tap on the map asks then. A refusal turns it off, silently.
    // The map's mount also asks (Z6 of slice F5-1b) and finds this request in flight, so there
    // is still one enable() per tap.
    if (next.kind === 'map' && compassOn && compassPermission.getSnapshot() === 'unknown') {
      const answer = compassPermission.request()
      if (answer !== null) {
        void answer.then((permission) => {
          if (permission === 'denied' || permission === 'unsupported') update(() => ({ compassOn: false }))
        })
      }
    }
    update((current) => {
      const keepsPanel =
        newSite === null &&
        current.openSite !== null &&
        (next.kind === 'map' || next.kind === 'site' || next.kind === 'record') &&
        next.projectId === current.openSite.projectId
      const keepsNewSite =
        current.newSite !== null && next.kind === 'map' && next.projectId === current.newSite.projectId
      return {
        screen: next,
        currentProjectId: 'projectId' in next ? next.projectId : current.currentProjectId,
        openSite: keepsPanel ? current.openSite : null,
        newSite: newSite ?? (keepsNewSite ? current.newSite : null),
      }
    })
  }

  /** A bar screen: the content, then the bar acting on the current project. */
  const withNav = (tab: NavTab, content: ReactNode) => (
    <div className="with-bottom-nav">
      {content}
      <BottomNav
        current={tab}
        project={currentProjectId === null ? null : snapshot.project(currentProjectId)}
        onMap={() => {
          if (currentProjectId !== null) go({ kind: 'map', projectId: currentProjectId })
        }}
        onList={() => {
          if (currentProjectId !== null) go({ kind: 'list', projectId: currentProjectId })
        }}
        onProjects={() => go(PROJECTS)}
        onSettings={() => go(SETTINGS)}
        onNewSite={(suggestedName) => {
          if (currentProjectId === null) return
          // + again while the mode is open on this map: nothing (the name typed stays).
          const aiming =
            screen.kind === 'map' && screen.projectId === currentProjectId && openNewSite?.projectId === currentProjectId
          if (aiming) return
          go({ kind: 'map', projectId: currentProjectId }, { projectId: currentProjectId, suggestedName })
        }}
        onNewProject={() => go(NEW_PROJECT)}
      />
    </div>
  )

  switch (screen.kind) {
    case 'projects':
      return withNav(
        'projects',
        <HomeScreen local={local} projects={snapshot.projects} onOpenProject={(projectId) => go({ kind: 'map', projectId })} />,
      )
    case 'settings':
      return withNav(
        'settings',
        <SettingsScreen
          store={store}
          email={email}
          pendingCount={snapshot.pendingCount}
          sync={snapshot.sync}
          appVersion={appVersion}
        />,
      )
    case 'newProject':
      return <NewProjectScreen commands={commands} onBack={() => go(PROJECTS)} onCreated={() => go(PROJECTS)} />
    case 'map': {
      const { projectId } = screen
      const saved = state.mapView
      const openSite = state.openSite
      const newSite = state.newSite
      return withNav(
        'map',
        // Keyed by project: another project's map is another Leaflet map, with its own start.
        <MapScreen
          key={projectId}
          view={snapshot.project(projectId)}
          tileApiKey={tileApiKey}
          geolocation={geolocation}
          heading={heading}
          compassPermission={compassPermission}
          compassOn={state.compassOn}
          onCompassChange={(on) => update(() => ({ compassOn: on }))}
          compassTapped={state.compassTapped}
          onCompassTapped={() => update(() => ({ compassTapped: true }))}
          newSite={newSite !== null && newSite.projectId === projectId ? newSite : null}
          onNewSiteClose={() => update(() => ({ newSite: null }))}
          commands={commands}
          savedView={saved !== null && saved.projectId === projectId ? saved.view : null}
          onViewChange={(view) => update(() => ({ mapView: { projectId, view } }))}
          openSiteId={openSite !== null && openSite.projectId === projectId ? openSite.baitSiteId : null}
          onOpenSiteChange={(baitSiteId) =>
            update(() => ({ openSite: baitSiteId === null ? null : { projectId, baitSiteId } }))
          }
          onRecord={(baitSiteId, type) => go({ kind: 'record', projectId, baitSiteId, type, from: 'map', back: 'map' })}
          onOpenHistory={(baitSiteId) => go({ kind: 'site', projectId, baitSiteId, from: 'map' })}
        />,
      )
    }
    case 'list': {
      const { projectId } = screen
      return withNav(
        'list',
        <ProjectScreen
          view={snapshot.project(projectId)}
          local={local}
          onOpenSite={(baitSiteId) => go({ kind: 'site', projectId, baitSiteId, from: 'list' })}
        />,
      )
    }
    case 'site': {
      const { projectId, baitSiteId, from } = screen
      return (
        <SiteScreen
          projectId={projectId}
          baitSiteId={baitSiteId}
          view={snapshot.project(projectId)}
          local={local}
          commands={commands}
          onBack={() => go(tabScreen(from, projectId))}
          onRecord={(type) => go({ kind: 'record', projectId, baitSiteId, type, from, back: 'site' })}
        />
      )
    }
    case 'record': {
      const { projectId, baitSiteId, from } = screen
      const back = () =>
        go(screen.back === 'map' ? { kind: 'map', projectId } : { kind: 'site', projectId, baitSiteId, from })
      return (
        <RecordEventScreen
          projectId={projectId}
          baitSiteId={baitSiteId}
          type={screen.type}
          view={snapshot.project(projectId)}
          commands={commands}
          onBack={back}
          onSaved={back}
        />
      )
    }
  }
}

function SignedIn({
  store,
  local,
  commands,
  geolocation,
  heading,
  compassPermission,
  tileApiKey,
  appVersion,
  email,
}: InnerProps & { email: string | null }) {
  const snapshot = useSyncExternalStore(local.subscribe, local.getSnapshot)

  switch (snapshot.status) {
    case 'none':
    case 'opening':
      return (
        <LocalStatusScreen store={store}>
          <p>{ptBR.loading}</p>
        </LocalStatusScreen>
      )
    case 'needsFirstOnline':
      return (
        <LocalStatusScreen store={store}>
          <p>{ptBR.localSession.needsFirstOnline}</p>
          <button type="button" onClick={() => store.retryBackendCheck()}>
            {ptBR.retry}
          </button>
        </LocalStatusScreen>
      )
    case 'failed':
      // No retry: reopening the database is not supported yet.
      return (
        <LocalStatusScreen store={store}>
          <p>{ptBR.localSession.failed}</p>
        </LocalStatusScreen>
      )
    case 'ready':
      return (
        <Ready
          store={store}
          local={local}
          commands={commands}
          geolocation={geolocation}
          heading={heading}
          compassPermission={compassPermission}
          tileApiKey={tileApiKey}
          appVersion={appVersion}
          email={email}
          snapshot={snapshot}
        />
      )
  }
}

function Body({ store, local, commands, geolocation, heading, compassPermission, tileApiKey, appVersion }: InnerProps) {
  const session = useSyncExternalStore(store.subscribe, store.getSnapshot)

  switch (session.status) {
    case 'loading':
      return (
        <main>
          <p>{ptBR.loading}</p>
        </main>
      )
    case 'signedOut':
      return <SignInScreen store={store} notice={session.notice} />
    case 'signedIn':
      return (
        <SignedIn
          store={store}
          local={local}
          commands={commands}
          geolocation={geolocation}
          heading={heading}
          compassPermission={compassPermission}
          tileApiKey={tileApiKey}
          appVersion={appVersion}
          email={session.email}
        />
      )
  }
}

function App({ store, local, commands, installed, geolocation, heading, tileApiKey, appVersion }: AppProps) {
  // One per run of the app (decision Z3 of slice F5-1): iOS keeps the answer while the page
  // lives, so neither a new session nor a remount of the map may forget it.
  const [compassPermission] = useState(() => createCompassPermission(heading))
  return (
    <>
      {/* In every state: on the iPhone a sign-in done in a Safari tab does not carry into
          the installed app, so installing first avoids doing it twice. Not dismissible. */}
      {!installed && <p className="install-banner">{ptBR.installBanner}</p>}
      <Body
        store={store}
        local={local}
        commands={commands}
        geolocation={geolocation}
        heading={heading}
        compassPermission={compassPermission}
        tileApiKey={tileApiKey}
        appVersion={appVersion}
      />
    </>
  )
}

export default App
