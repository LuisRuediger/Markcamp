import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createFakeLocalStore } from '../core/fakeLocalStore'
import { toHistoryInstant, type HistoryInstant } from '../core/historyOrder'
import { createLocalCommands } from '../core/localCommands'
import type { LocalSessionSnapshot } from '../core/localSession'
import type { HeadingPermission } from '../core/ports'
import { LOADING, type LocalEvent, type LocalStore, type Observable, type ProjectsRaw } from '../core/localStore'
import type { SessionSnapshot } from '../core/sessionStore'
import App from './App'
import { createFakeGeolocation } from './fakeGeolocation'
import { createFakeHeading } from './fakeHeading'
import { createFakeLocalSession, createReadyLocalSession } from './fakeLocalSession'
import { createFakeStore } from './fakeSessionStore'
import { ptBR } from './i18n/pt-BR'

const SIGNED_IN: SessionSnapshot = { status: 'signedIn', email: 'a@b.c', backend: 'ok' }

// The map and the Lista have the same header card, its h1 the project line (decision II1 of
// slice F5-3b): what tells them apart is the map's compass and the Lista's numbers.

/** The map's h1 with this project line, or null when the map of that project is not shown. */
function mapLine(line: string): HTMLElement | null {
  if (screen.queryByRole('button', { name: ptBR.map.compass }) === null) return null
  return screen.queryByRole('heading', { level: 1, name: line })
}

/** The Lista's h1 with this project line, or null when the Lista of that project is not shown. */
function listLine(line: string): HTMLElement | null {
  if (screen.queryByRole('region', { name: ptBR.sites.statsLabel }) === null) return null
  return screen.queryByRole('heading', { level: 1, name: line })
}

function awaited(find: (line: string) => HTMLElement | null, line: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = find(line)
    if (found === null) throw new Error(`not shown: ${line}`)
    return found
  })
}

const findMap = (line: string) => awaited(mapLine, line)
const findList = (line: string) => awaited(listLine, line)

function renderApp(
  session: SessionSnapshot,
  local = createFakeLocalSession(),
  installed = true,
) {
  const store = createFakeStore(session)
  const commands = createLocalCommands(local, { newId: () => 'id-1' }, () => new Date('2026-11-12T12:00:00Z'))
  render(
    <App
      store={store}
      local={local}
      commands={commands}
      installed={installed}
      geolocation={createFakeGeolocation().port}
      heading={createFakeHeading().port}
      tileApiKey="key"
      appVersion="abc1234"
    />,
  )
  return { store, local }
}

function localIn(status: Exclude<LocalSessionSnapshot['status'], 'ready'>) {
  return createFakeLocalSession({ status })
}

test('session loading shows the loading line and no sign-in form', () => {
  renderApp({ status: 'loading' })

  expect(screen.getByText(ptBR.loading)).toBeTruthy()
  expect(screen.queryByRole('button', { name: ptBR.signIn.submit })).toBeNull()
})

test('signedOut shows the sign-in screen and no projects', () => {
  renderApp({ status: 'signedOut', notice: null })

  expect(screen.getByRole('button', { name: ptBR.signIn.submit })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: ptBR.projects.title })).toBeNull()
})

describe('signed in, by local session status', () => {
  test.each(['none', 'opening'] as const)('%s shows the loading line and sign-out', (status) => {
    const { store } = renderApp(SIGNED_IN, localIn(status))

    expect(screen.getByText(ptBR.loading)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: ptBR.projects.title })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: ptBR.home.signOut }))
    expect(store.signOut).toHaveBeenCalledOnce()
  })

  test('needsFirstOnline shows its text, and Tentar de novo calls retryBackendCheck', () => {
    const { store } = renderApp(SIGNED_IN, localIn('needsFirstOnline'))

    expect(screen.getByText(ptBR.localSession.needsFirstOnline)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: ptBR.retry }))

    expect(store.retryBackendCheck).toHaveBeenCalledOnce()
  })

  test('failed shows its text, no retry button, and sign-out', () => {
    const { store } = renderApp(SIGNED_IN, localIn('failed'))

    expect(screen.getByText(ptBR.localSession.failed)).toBeTruthy()
    expect(screen.queryByRole('button', { name: ptBR.retry })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: ptBR.home.signOut }))
    expect(store.signOut).toHaveBeenCalledOnce()
  })

  test('ready shows the home screen with the projects', async () => {
    renderApp(SIGNED_IN, createReadyLocalSession().local)

    // After the start is decided (slice F4-2b): nothing stored, so Projects.
    expect(await screen.findByRole('heading', { name: ptBR.projects.title })).toBeTruthy()
    expect(await screen.findByText(ptBR.projects.empty)).toBeTruthy()
    expect(screen.queryByRole('button', { name: ptBR.signIn.submit })).toBeNull()
  })
})

describe('navigation', () => {
  const PROJECT_ID = 'p-1'
  const OTHER_ID = 'p-2'

  // jsdom has no layout: Leaflet would see a 0 × 0 map and load no tile. With a size, the
  // tiles it asks for say the zoom it is at (…/landscape/{z}/…), which is how these tests see
  // whether the map kept its view. The images themselves are never fetched.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function installed(baitSiteId: string, projectId: string, occurredAt: HistoryInstant): LocalEvent {
    return {
      id: `${baitSiteId}-installed`,
      projectId,
      baitSiteId,
      type: 'INSTALLED',
      occurredAt,
      speciesId: null,
      identifiedEventId: null,
      recordedAt: '2026-11-03T12:00:00Z',
    }
  }

  /**
   * A fake LocalStore with project "Apiário" (sites Isca 1 and Isca 2, about 50 m apart: two
   * markers, not one stack, close enough for the fit to stop at its maximum zoom) and project
   * "Outro" (one site, Isca 9, elsewhere), and the given last project.
   */
  async function populatedStore(lastProjectId: string | null = null) {
    const fakeStore = createFakeLocalStore()
    await fakeStore.replaceProjects([
      { id: PROJECT_ID, name: 'Apiário', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' },
      { id: OTHER_ID, name: 'Outro', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' },
    ])
    const occurredAt = toHistoryInstant('2026-11-03T10:00:00Z')
    if (occurredAt === null) throw new Error('not an instant')
    await fakeStore.replaceProjectSnapshot(PROJECT_ID, {
      baitSites: ['Isca 1', 'Isca 2'].map((name, index) => ({
        id: `s-${index + 1}`,
        projectId: PROJECT_ID,
        name,
        latitude: -27.1,
        longitude: -49.1 - index * 0.0005,
        locationAccuracyM: 5,
        createdAt: '2026-11-03T12:00:00Z',
      })),
      events: ['s-1', 's-2'].map((baitSiteId) => installed(baitSiteId, PROJECT_ID, occurredAt)),
      species: [],
    })
    await fakeStore.replaceProjectSnapshot(OTHER_ID, {
      baitSites: [
        {
          id: 's-9',
          projectId: OTHER_ID,
          name: 'Isca 9',
          latitude: -26.5,
          longitude: -48.5,
          locationAccuracyM: 5,
          createdAt: '2026-11-03T12:00:00Z',
        },
      ],
      events: [installed('s-9', OTHER_ID, occurredAt)],
      species: [],
    })
    if (lastProjectId !== null) await fakeStore.writeLastProject(lastProjectId)
    return fakeStore
  }

  /** Signed in and ready over `store`, without waiting for the start to be decided. */
  function renderReadyOver(fakeStore: LocalStore) {
    const ready = createReadyLocalSession(fakeStore)
    const geo = createFakeGeolocation()
    const heading = createFakeHeading()
    const store = createFakeStore(SIGNED_IN)
    const commands = createLocalCommands(ready.local, { newId: () => 'id-1' }, () => new Date('2026-11-12T12:00:00Z'))
    render(
      <App
        store={store}
        local={ready.local}
        commands={commands}
        installed
        geolocation={geo.port}
        heading={heading.port}
        tileApiKey="key"
        appVersion="abc1234"
      />,
    )
    return { ...ready, geo, heading }
  }

  /** Signed in and ready over populatedStore(), with nothing stored: the start is Projects. */
  async function renderReady() {
    const rendered = renderReadyOver(await populatedStore())
    await screen.findByRole('button', { name: 'Apiário' })
    return rendered
  }

  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const back = () => click(ptBR.nav.back)
  const projectsHeading = () => screen.queryByRole('heading', { name: ptBR.projects.title })
  /** The map of Apiário. */
  const mapShown = () => mapLine('Apiário · 2 iscas') !== null
  /** The Lista of Apiário: its h1, the map's too, and its numbers. */
  const listHeading = () => listLine('Apiário · 2 iscas')
  /** The New site panel over the map (slice F5-1): its title. */
  const newSiteHeading = () => screen.queryByRole('heading', { name: ptBR.sites.newSite })
  const nameInput = () => screen.getByLabelText<HTMLInputElement>(ptBR.sites.nameLabel)
  const aimHint = () => screen.queryByText(ptBR.map.aimHint)
  const newProjectHeading = () => screen.queryByRole('heading', { name: ptBR.projects.newProject })
  const settingsHeading = () => screen.queryByRole('heading', { name: ptBR.settings.title })
  const recordHeading = () => screen.queryByRole('heading', { name: 'Registrar inspeção' })
  /** The site panel over the map (slice F4-7). */
  const sitePanel = () => screen.queryByRole('region', { name: 'Isca 1' })
  /** The site panel open and compact: not the full history (slice F5-2a). */
  const compactPanelShown = () => {
    const panel = sitePanel()
    return panel !== null && !panel.classList.contains('site-panel--history') && screen.queryByRole('button', { name: ptBR.map.panelHistory }) !== null
  }

  /** The zoom of the tiles the map asked for. */
  function tileZoom(): number {
    const tile = document.querySelector<HTMLImageElement>('img.leaflet-tile')
    if (tile === null) throw new Error('no tile')
    return Number(new URL(tile.src).pathname.split('/')[2])
  }

  /** "+" on the focused map: Leaflet's keyboard zoom, a move made by the user. */
  function zoomIn() {
    const map = document.querySelector('.leaflet-container')
    if (map === null) throw new Error('no map')
    fireEvent.focus(map)
    fireEvent.keyDown(document, { keyCode: 187, key: '+' })
  }

  async function openProject() {
    click('Apiário')
    await findMap('Apiário · 2 iscas')
  }

  /** The map of Apiário, then the panel of Isca 1. */
  async function openPanel() {
    await openProject()
    click('Isca 1, Armada')
    expect(sitePanel()).not.toBeNull()
  }

  async function openList() {
    await openProject()
    click(ptBR.nav.list)
    await screen.findByText('Isca 2')
  }

  test('a new session starts at Projects, with Mapa and Lista disabled and + as Novo projeto', async () => {
    await renderReady()

    expect(projectsHeading()).toBeTruthy()
    const disabled = [ptBR.nav.map, ptBR.nav.list, ptBR.projects.newProject, ptBR.nav.settings].map(
      (name) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled,
    )
    expect(disabled).toEqual([true, true, false, false])
  })

  test('tapping a project opens its map: the header, one marker per site, the bar', async () => {
    await renderReady()

    await openProject()

    expect(projectsHeading()).toBeNull()
    expect(screen.getByRole('button', { name: 'Isca 1, Armada' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Isca 2, Armada' })).toBeTruthy()
    expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')
  })

  test('Projetos from the map goes to Projects; Mapa then reopens the same project', async () => {
    await renderReady()
    await openProject()

    click(ptBR.nav.projects)
    expect(projectsHeading()).toBeTruthy()
    expect(mapShown()).toBe(false)

    click(ptBR.nav.map)
    expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
  })

  test('a marker opens the site panel; "Ver histórico completo" stays on the map, no new screen, the bar still there (slice F5-2a)', async () => {
    await renderReady()
    await openProject()

    click('Isca 1, Armada')
    expect(compactPanelShown()).toBe(true)

    click(ptBR.map.panelHistory)
    // Still the map, with the panel turned into the history over it.
    expect(mapShown()).toBe(true)
    expect(sitePanel()?.classList.contains('site-panel--history')).toBe(true)
    expect(screen.getByRole('heading', { name: ptBR.sites.historyHeading })).toBeTruthy()
    expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')
    expect(screen.queryByRole('button', { name: ptBR.nav.back })).toBeNull()
  })

  test('a site on the Lista opens the map, Mapa current in the bar, with its panel open and compact (AA5)', async () => {
    await renderReady()
    await openList()
    expect(listHeading()).toBeTruthy()

    click('Isca 1 Armada · desde 03/11')

    expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
    expect(listHeading()).toBeNull()
    expect(compactPanelShown()).toBe(true)
    expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')
  })

  test('the map watches the position once, in the New site mode too (slices F4-3 and F5-1)', async () => {
    const { geo } = await renderReady()
    expect(geo.watch).not.toHaveBeenCalled()

    await openProject()
    expect(geo.watch).toHaveBeenCalledOnce()
    expect(geo.activeCount()).toBe(1)

    click(ptBR.sites.newSite)
    expect(newSiteHeading()).toBeTruthy()
    click(ptBR.map.panelClose)
    expect(geo.watch).toHaveBeenCalledOnce()
    expect(geo.activeCount()).toBe(1)

    // Leaving the map for a screen without GPS stops it.
    click(ptBR.nav.list)
    await screen.findByText('Isca 2')
    expect(geo.activeCount()).toBe(0)
  })

  describe('New site, a mode of the map (decision C3-b of slice F5-1)', () => {
    test('+ on the map opens the crosshair mode: "Novo ponto" with "Isca 3", the hint; + again changes nothing', async () => {
      const { geo } = await renderReady()
      await openProject()

      click(ptBR.sites.newSite)
      expect(newSiteHeading()).toBeTruthy()
      expect(nameInput().value).toBe('Isca 3')
      expect(aimHint()).toBeTruthy()
      expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')

      fireEvent.change(nameInput(), { target: { value: 'Ipê' } })
      click(ptBR.sites.newSite)
      expect(screen.getAllByRole('region', { name: ptBR.sites.newSite })).toHaveLength(1)
      expect(nameInput().value).toBe('Ipê')
      // The map's own watch only: the mode starts none.
      expect(geo.watch).toHaveBeenCalledOnce()
    })

    test.each([
      ['the Lista', async () => {
        await openList()
      }],
      ['Ajustes', async () => {
        await openProject()
        click(ptBR.nav.settings)
        expect(settingsHeading()).toBeTruthy()
      }],
    ])('+ on %s opens the map of the current project in the mode', async (_name, before) => {
      await renderReady()
      await before()

      click(ptBR.sites.newSite)

      expect(await screen.findByRole('heading', { name: ptBR.sites.newSite })).toBeTruthy()
      expect(nameInput().value).toBe('Isca 3')
      expect(aimHint()).toBeTruthy()
      expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')
      expect(screen.getByRole('button', { name: 'Isca 1, Armada' })).toBeTruthy()
    })

    test.each([
      ['Lista', () => click(ptBR.nav.list)],
      ['Projetos', () => click(ptBR.nav.projects)],
      ['Ajustes', () => click(ptBR.nav.settings)],
    ])('in the mode, %s discards it: back on the map by Mapa, no panel', async (_name, leave) => {
      await renderReady()
      await openProject()
      click(ptBR.sites.newSite)

      leave()
      expect(newSiteHeading()).toBeNull()
      click(ptBR.nav.map)

      expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
      expect(newSiteHeading()).toBeNull()
      expect(aimHint()).toBeNull()
    })

    test('in the mode, Mapa keeps it, with what was typed', async () => {
      await renderReady()
      await openProject()
      click(ptBR.sites.newSite)
      fireEvent.change(nameInput(), { target: { value: 'Ipê' } })

      click(ptBR.nav.map)

      expect(newSiteHeading()).toBeTruthy()
      expect(nameInput().value).toBe('Ipê')
    })

    test('in the mode, another project discards it', async () => {
      await renderReady()
      await openProject()
      click(ptBR.sites.newSite)

      click(ptBR.nav.projects)
      click('Outro')
      await findMap('Outro · 1 isca')
      expect(newSiteHeading()).toBeNull()
      click(ptBR.nav.projects)
      click('Apiário')

      expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
      expect(newSiteHeading()).toBeNull()
    })

    test.each([
      ['the X', () => click(ptBR.map.panelClose)],
      ['Escape', () => fireEvent.keyDown(nameInput(), { key: 'Escape' })],
    ])('%s closes it and stays on the map', async (_name, close) => {
      await renderReady()
      await openProject()
      click(ptBR.sites.newSite)

      close()

      expect(newSiteHeading()).toBeNull()
      expect(mapLine('Apiário · 2 iscas')).toBeTruthy()
      // Closed for good: Mapa does not bring it back.
      click(ptBR.nav.map)
      expect(newSiteHeading()).toBeNull()
    })

    test("'queued' on Salvar closes it and stays on the map; the site is queued with no accuracy", async () => {
      const { local } = await renderReady()
      await openProject()
      click(ptBR.sites.newSite)

      click(ptBR.sites.save)

      expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
      expect(newSiteHeading()).toBeNull()
      expect(local.submit).toHaveBeenCalledOnce()
      expect(local.submit.mock.calls[0]?.[0]).toMatchObject({ kind: 'createBaitSite', name: 'Isca 3', locationAccuracyM: null })
    })

    test('opening it closes the site panel; closing it brings no panel back', async () => {
      await renderReady()
      await openPanel()

      click(ptBR.sites.newSite)
      expect(sitePanel()).toBeNull()
      expect(newSiteHeading()).toBeTruthy()

      click(ptBR.map.panelClose)
      expect(sitePanel()).toBeNull()
    })

    test('a site marker in the mode opens nothing', async () => {
      await renderReady()
      await openProject()
      click(ptBR.sites.newSite)

      fireEvent.click(screen.getByRole('button', { name: 'Isca 1, Armada' }))

      expect(sitePanel()).toBeNull()
      expect(newSiteHeading()).toBeTruthy()
    })
  })

  test('+ on Projects, after a project was opened: Novo projeto, no bar; Voltar goes back to Projects', async () => {
    const { geo } = await renderReady()
    await openProject()
    click(ptBR.nav.projects)

    click(ptBR.projects.newProject)
    expect(newProjectHeading()).toBeTruthy()
    expect(newSiteHeading()).toBeNull()
    // The map watched before Projetos; nothing watches on Novo projeto.
    expect(geo.activeCount()).toBe(0)
    expect(screen.queryByRole('navigation')).toBeNull()

    back()
    expect(projectsHeading()).toBeTruthy()
    expect(newProjectHeading()).toBeNull()
    // The current project is still the one opened before.
    click(ptBR.nav.map)
    expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
  })

  test("creating a project goes back to Projects, with the new project's row and no pending mark (AA11)", async () => {
    const { local, store } = await renderReady()
    // This fake's submit enqueues for real, so the merge view shows the new row.
    local.submit.mockImplementation(async (payload) => {
      await store.enqueue(payload)
      return 'queued'
    })

    click(ptBR.projects.newProject)
    fireEvent.change(screen.getByLabelText(ptBR.projects.nameLabel), { target: { value: 'Sítio novo' } })
    click(ptBR.projects.create)

    const row = (await screen.findByRole('button', { name: 'Sítio novo' })).closest('li')
    expect(projectsHeading()).toBeTruthy()
    expect(newProjectHeading()).toBeNull()
    expect(row?.textContent).toBe('Sítio novo')
  })

  test('first use, no project opened: + on Projects opens Novo projeto, and Ajustes opens', async () => {
    await renderReady()

    click(ptBR.projects.newProject)
    expect(newProjectHeading()).toBeTruthy()
    back()
    expect(projectsHeading()).toBeTruthy()

    click(ptBR.nav.settings)
    expect(settingsHeading()).toBeTruthy()
    expect(screen.getByRole('button', { name: ptBR.nav.settings }).getAttribute('aria-current')).toBe('page')
    // Still no current project: + on Ajustes is Novo ponto, disabled.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ptBR.sites.newSite }).disabled).toBe(true)
  })

  test('Ajustes from the map, then Mapa goes back to the same project', async () => {
    await renderReady()
    await openProject()

    click(ptBR.nav.settings)
    expect(settingsHeading()).toBeTruthy()
    expect(mapShown()).toBe(false)

    click(ptBR.nav.map)
    expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
    expect(settingsHeading()).toBeNull()
  })

  test('the build version reaches Ajustes', async () => {
    await renderReady()

    click(ptBR.nav.settings)

    expect(screen.getByText(ptBR.settings.version('abc1234'))).toBeTruthy()
  })

  test('a new ready snapshot starts at Projects, even from Ajustes', async () => {
    const { local } = await renderReady()
    await openProject()
    click(ptBR.nav.settings)

    const next = createReadyLocalSession()
    const nextSnapshot = next.local.getSnapshot()
    act(() => {
      local.setSnapshot({ status: 'none' })
      local.setSnapshot(nextSnapshot)
    })

    // After the start is decided: the new store has no last project.
    expect(await screen.findByRole('heading', { name: ptBR.projects.title })).toBeTruthy()
    expect(settingsHeading()).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ptBR.nav.map }).disabled).toBe(true)
  })

  test('the map keeps its view for the same project, and not for another', async () => {
    await renderReady()
    await openProject()
    // Two sites close together: the fit stops at its maximum zoom, 17.
    expect(tileZoom()).toBe(17)

    zoomIn()
    expect(tileZoom()).toBe(18)

    // Through the panel, its history, its form and back.
    click('Isca 1, Armada')
    click(ptBR.map.panelHistory)
    click(ptBR.map.closeHistory)
    click(ptBR.sites.eventTypes.INSPECTED)
    expect(recordHeading()).toBeTruthy()
    click(ptBR.projects.cancel)
    expect(compactPanelShown()).toBe(true)
    expect(tileZoom()).toBe(18)

    // Through Projects and Mapa.
    click(ptBR.nav.projects)
    click(ptBR.nav.map)
    await findMap('Apiário · 2 iscas')
    expect(tileZoom()).toBe(18)

    // Another project starts from its own sites: one site, zoom 16.
    click(ptBR.nav.projects)
    click('Outro')
    await findMap('Outro · 1 isca')
    expect(tileZoom()).toBe(16)

    // Back to the first: the view saved for it is still there.
    click(ptBR.nav.projects)
    click('Apiário')
    await findMap('Apiário · 2 iscas')
    expect(tileZoom()).toBe(18)
  })

  test('a new ready snapshot starts at Projects, even if the previous session was on a map', async () => {
    const { local } = await renderReady()
    await openProject()

    // Sign-out and the next session's ready snapshot before React renders in between: the
    // screen component stays mounted and only the snapshot changes.
    const next = createReadyLocalSession()
    const nextSnapshot = next.local.getSnapshot()
    act(() => {
      local.setSnapshot({ status: 'none' })
      local.setSnapshot(nextSnapshot)
    })

    // After the start is decided: the new store has no last project.
    expect(await screen.findByRole('heading', { name: ptBR.projects.title })).toBeTruthy()
    expect(mapShown()).toBe(false)
    expect(await screen.findByText(ptBR.projects.empty)).toBeTruthy()
    // No current project either: the previous session's project is not one tap away.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ptBR.nav.map }).disabled).toBe(true)
  })

  describe('the site panel kept in memory (decision Y8 of slice F4-7)', () => {
    test.each([
      ['Lista', () => click(ptBR.nav.list)],
      ['Projetos', () => click(ptBR.nav.projects)],
      ['Ajustes', () => click(ptBR.nav.settings)],
    ])('leaving by %s and coming back by Mapa: no panel', async (_name, leave) => {
      await renderReady()
      await openPanel()

      leave()
      expect(mapShown()).toBe(false)
      click(ptBR.nav.map)

      expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
      expect(sitePanel()).toBeNull()
    })

    test('a new session: no panel', async () => {
      const { local } = await renderReady()
      await openPanel()

      // The next session opens on its own last project's map: the same project here.
      const next = createReadyLocalSession(await populatedStore(PROJECT_ID))
      const nextSnapshot = next.local.getSnapshot()
      act(() => {
        local.setSnapshot({ status: 'none' })
        local.setSnapshot(nextSnapshot)
      })

      expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
      expect(sitePanel()).toBeNull()
    })
  })

  describe('the compass on/off (slices F4-5 and F5-1)', () => {
    const compass = () => screen.getByRole('button', { name: ptBR.map.compass })
    const pressed = () => compass().getAttribute('aria-pressed')

    /**
     * Answers the pending enable(): the one asked in the tap that opened the map (Z3 (i)), or by
     * the map opening with no tap (Z6 of slice F5-1b), whichever came first: the other finds it
     * in flight.
     */
    async function answer(heading: ReturnType<typeof createFakeHeading>, permission: HeadingPermission) {
      await act(async () => {
        heading.answer(permission)
      })
      // A heading at once: these tests run on real timers, and on a slow run the 3 s "no
      // compass" timer would turn it off.
      if (permission === 'granted') act(() => heading.emit(244))
    }

    test('a new session starts with the compass on (decision Z2)', async () => {
      const { heading, local } = await renderReady()
      await openProject()
      expect(pressed()).toBe('true')
      // Off by the button.
      click(ptBR.map.compass)
      expect(pressed()).toBe('false')

      // The next session opens on its own last project's map.
      const next = createReadyLocalSession(await populatedStore(PROJECT_ID))
      const nextSnapshot = next.local.getSnapshot()
      act(() => {
        local.setSnapshot({ status: 'none' })
        local.setSnapshot(nextSnapshot)
      })

      await findMap('Apiário · 2 iscas')
      expect(pressed()).toBe('true')
      expect(heading.activeCount()).toBe(0)
    })

    test('the tap that opens a project asks for the compass inside it (Z3 (i)); granted: listening, no notice', async () => {
      const { heading } = await renderReady()

      click('Apiário')
      // Inside the click, before anything awaited.
      expect(heading.enable).toHaveBeenCalledOnce()
      await findMap('Apiário · 2 iscas')
      await answer(heading, 'granted')

      expect(pressed()).toBe('true')
      expect(heading.activeCount()).toBe(1)
      expect(screen.queryByRole('status')).toBeNull()
    })

    test("the bar's Mapa asks inside the click while the permission is unknown; once answered, not again", async () => {
      const { heading } = await renderReady()
      await openProject()
      // Safari: not a gesture. Still unknown.
      await answer(heading, 'needsGesture')
      click(ptBR.nav.list)
      await screen.findByText('Isca 2')

      click(ptBR.nav.map)
      expect(heading.enable).toHaveBeenCalledTimes(2)
      await findMap('Apiário · 2 iscas')
      await answer(heading, 'granted')

      click(ptBR.nav.list)
      await screen.findByText('Isca 2')
      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')
      act(() => heading.emit(244))
      expect(heading.enable).toHaveBeenCalledTimes(2)
      expect(pressed()).toBe('true')
      expect(heading.activeCount()).toBe(1)
    })

    test("'denied' turns it off with no notice; off stays off after leaving the map and coming back", async () => {
      const { heading } = await renderReady()
      await openProject()

      await answer(heading, 'denied')
      expect(pressed()).toBe('false')
      expect(screen.queryByRole('status')).toBeNull()

      click(ptBR.nav.list)
      await screen.findByText('Isca 2')
      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')
      expect(pressed()).toBe('false')
      expect(heading.enable).toHaveBeenCalledOnce()
      expect(heading.watch).not.toHaveBeenCalled()
    })

    test('a session that opens straight on the map asks with no event fired (Z6 of slice F5-1b); granted: listening', async () => {
      const { heading } = renderReadyOver(await populatedStore(PROJECT_ID))

      await findMap('Apiário · 2 iscas')
      expect(heading.enable).toHaveBeenCalledOnce()
      await answer(heading, 'granted')

      expect(pressed()).toBe('true')
      expect(heading.activeCount()).toBe(1)
      expect(screen.queryByRole('status')).toBeNull()
    })

    test("opened straight on the map, then Lista: the bar's Mapa asks inside the click, once in total (the map's mount finds it in flight)", async () => {
      const { heading } = renderReadyOver(await populatedStore(PROJECT_ID))
      await findMap('Apiário · 2 iscas')
      // Safari: not a gesture. Still unknown.
      await answer(heading, 'needsGesture')
      click(ptBR.nav.list)
      await screen.findByText('Isca 2')
      // Whether the Lista was still on screen at each call: true inside go, false at the mount.
      const fromTheList: boolean[] = []
      const enable = heading.enable.getMockImplementation()
      if (enable === undefined) throw new Error('no enable')
      heading.enable.mockImplementation(() => {
        fromTheList.push(listHeading() !== null)
        return enable()
      })

      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')

      expect(fromTheList).toEqual([true])
      expect(heading.enable).toHaveBeenCalledTimes(2)
    })

    test('on in the map, to Lista and back to Mapa: still on, listening again, no second enable()', async () => {
      const { heading } = await renderReady()
      await openProject()
      await answer(heading, 'granted')
      expect(heading.activeCount()).toBe(1)

      click(ptBR.nav.list)
      await screen.findByText('Isca 2')
      expect(heading.activeCount()).toBe(0)

      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')
      act(() => heading.emit(244))
      expect(pressed()).toBe('true')
      expect(heading.activeCount()).toBe(1)
      expect(heading.enable).toHaveBeenCalledOnce()
    })
  })

  describe('the start on the last project (slice F4-2b)', () => {
    const enabled = (name: string) => !screen.getByRole<HTMLButtonElement>('button', { name }).disabled

    test("the last project stored and in the list: the app opens on its map, as the current project", async () => {
      const { local } = renderReadyOver(await populatedStore(PROJECT_ID))

      expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
      expect(projectsHeading()).toBeNull()
      expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')
      expect([enabled(ptBR.nav.map), enabled(ptBR.nav.list)]).toEqual([true, true])
      expect(enabled(ptBR.sites.newSite)).toBe(true)
      expect(screen.queryByRole('button', { name: ptBR.projects.newProject })).toBeNull()

      // Opening it again is not a change of the current project: nothing is written.
      click(ptBR.nav.list)
      expect(await findList('Apiário · 2 iscas')).toBeTruthy()
      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')
      expect(local.rememberProject).not.toHaveBeenCalled()
    })

    test('the last project stored but gone from the list: Projects, no current project', async () => {
      renderReadyOver(await populatedStore('p-gone'))

      expect(await screen.findByRole('heading', { name: ptBR.projects.title })).toBeTruthy()
      expect(mapShown()).toBe(false)
      expect(enabled(ptBR.nav.map)).toBe(false)
    })

    /** `store` with one of its two start sources held at loading until release() is called. */
    function holding(fakeStore: LocalStore, held: 'last project' | 'list') {
      let release: () => void = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      if (held === 'last project') {
        return { store: { ...fakeStore, readLastProject: () => gate.then(() => fakeStore.readLastProject()) }, release }
      }
      const observeProjects = (): Observable<ProjectsRaw> => {
        const inner = fakeStore.observeProjects()
        let open = false
        void gate.then(() => {
          open = true
        })
        return {
          subscribe(listener) {
            const unsubscribe = inner.subscribe(listener)
            void gate.then(listener)
            return unsubscribe
          },
          getSnapshot: () => (open ? inner.getSnapshot() : LOADING),
        }
      }
      return { store: { ...fakeStore, observeProjects }, release }
    }

    test.each(['last project', 'list'] as const)(
      'while the %s is loading: the loading text, neither Projects nor the map',
      async (held) => {
        const gated = holding(await populatedStore(PROJECT_ID), held)
        renderReadyOver(gated.store)
        // The other source has loaded by now.
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20))
        })

        expect(screen.getByText(ptBR.loading)).toBeTruthy()
        expect(projectsHeading()).toBeNull()
        expect(mapShown()).toBe(false)

        await act(async () => gated.release())
        expect(await findMap('Apiário · 2 iscas')).toBeTruthy()
        expect(screen.queryByText(ptBR.loading)).toBeNull()
      },
    )

    test('rememberProject: once when a project is opened, not on screen changes, again for another project', async () => {
      const { local } = await renderReady()

      await openProject()
      expect(local.rememberProject.mock.calls).toEqual([[PROJECT_ID]])

      click(ptBR.nav.list)
      await screen.findByText('Isca 2')
      click(ptBR.nav.settings)
      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')
      expect(local.rememberProject.mock.calls).toEqual([[PROJECT_ID]])

      click(ptBR.nav.projects)
      click('Outro')
      await findMap('Outro · 1 isca')
      expect(local.rememberProject.mock.calls).toEqual([[PROJECT_ID], [OTHER_ID]])
    })

    test('decided once: a list change that removes the project does not move the screen to Projects', async () => {
      const { store, projects } = renderReadyOver(await populatedStore(PROJECT_ID))
      await findMap('Apiário · 2 iscas')

      await act(async () => {
        await store.replaceProjects([{ id: OTHER_ID, name: 'Outro', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' }])
      })
      await vi.waitFor(() => {
        const listed = projects.getSnapshot()
        expect(listed.status === 'ready' && listed.value.map((entry) => entry.id)).toEqual([OTHER_ID])
      })

      // The map stays, as for any project that vanished while open.
      expect(await screen.findByRole('heading', { name: ptBR.sites.projectNotFound })).toBeTruthy()
      expect(projectsHeading()).toBeNull()
      expect(screen.getByRole('button', { name: ptBR.nav.map }).getAttribute('aria-current')).toBe('page')
    })

    test("a new ready snapshot opens its own store's last project, not the previous session's", async () => {
      const { local } = await renderReady()
      await openProject()

      const next = createReadyLocalSession(await populatedStore(OTHER_ID))
      const nextSnapshot = next.local.getSnapshot()
      act(() => {
        local.setSnapshot({ status: 'none' })
        local.setSnapshot(nextSnapshot)
      })

      expect(await findMap('Outro · 1 isca')).toBeTruthy()
      expect(mapShown()).toBe(false)
      // The current project is the new one: Lista shows Outro.
      click(ptBR.nav.list)
      expect(await findList('Outro · 1 isca')).toBeTruthy()
    })
  })

  describe('the form in the site panel (slices F3-3a and F5-2b)', () => {
    test('a type button turns the panel into the form, over the map; its X goes back to the panel, compact', async () => {
      await renderReady()
      await openPanel()

      click(ptBR.sites.eventTypes.INSPECTED)
      expect(recordHeading()).toBeTruthy()
      expect(mapShown()).toBe(true)

      click(ptBR.projects.cancel)
      expect(recordHeading()).toBeNull()
      expect(compactPanelShown()).toBe(true)
    })

    test("'queued' goes back to the panel, compact, on the map", async () => {
      const { local } = await renderReady()
      await openPanel()
      click(ptBR.sites.eventTypes.INSPECTED)

      click(ptBR.sites.save)

      await vi.waitFor(() => expect(compactPanelShown()).toBe(true))
      expect(mapShown()).toBe(true)
      expect(local.submit).toHaveBeenCalledOnce()
      expect(local.submit.mock.calls[0]?.[0]).toMatchObject({ kind: 'recordEvent', baitSiteId: 's-1', type: 'INSPECTED' })
    })

    test('from a site opened on the Lista: the form, then Cancelar, back to its panel', async () => {
      await renderReady()
      await openList()
      click('Isca 1 Armada · desde 03/11')
      await findMap('Apiário · 2 iscas')

      click(ptBR.sites.eventTypes.INSPECTED)
      click(ptBR.projects.cancel)

      expect(compactPanelShown()).toBe(true)
      expect(listHeading()).toBeNull()
    })

    test('(n6) the bar\'s Mapa keeps the form, with what was chosen', async () => {
      await renderReady()
      await openPanel()
      click(ptBR.sites.eventTypes.INSPECTED)
      click(ptBR.sites.changeDate)
      fireEvent.change(screen.getByLabelText(ptBR.sites.dateLabel), { target: { value: '2026-11-05T08:15' } })

      click(ptBR.nav.map)

      expect(recordHeading()).toBeTruthy()
      expect(screen.getByLabelText<HTMLInputElement>(ptBR.sites.dateLabel).value).toBe('2026-11-05T08:15')
    })

    test('(n6) Lista discards it with the panel (Y8): back on Mapa, no panel; the site opens compact', async () => {
      await renderReady()
      await openPanel()
      click(ptBR.sites.eventTypes.INSPECTED)

      click(ptBR.nav.list)
      await screen.findByText('Isca 2')
      click(ptBR.nav.map)
      await findMap('Apiário · 2 iscas')

      expect(recordHeading()).toBeNull()
      expect(sitePanel()).toBeNull()
      click('Isca 1, Armada')
      expect(compactPanelShown()).toBe(true)
    })

    test('(n6) "+" discards it: the panel closes and New site opens', async () => {
      await renderReady()
      await openPanel()
      click(ptBR.sites.eventTypes.INSPECTED)

      click(ptBR.sites.newSite)

      expect(recordHeading()).toBeNull()
      expect(sitePanel()).toBeNull()
      expect(newSiteHeading()).toBeTruthy()
    })

    test('a new ready snapshot starts at Projects, even from the form', async () => {
      const { local } = await renderReady()
      await openPanel()
      click(ptBR.sites.eventTypes.INSPECTED)

      const next = createReadyLocalSession()
      const nextSnapshot = next.local.getSnapshot()
      act(() => {
        local.setSnapshot({ status: 'none' })
        local.setSnapshot(nextSnapshot)
      })

      // After the start is decided: the new store has no last project.
      expect(await screen.findByRole('heading', { name: ptBR.projects.title })).toBeTruthy()
      expect(recordHeading()).toBeNull()
      expect(await screen.findByText(ptBR.projects.empty)).toBeTruthy()
    })

    test('no sync bar and no Sair with the form open; the bottom bar stays', async () => {
      await renderReady()
      await openPanel()
      click(ptBR.sites.eventTypes.INSPECTED)

      expect(recordHeading()).toBeTruthy()
      expect(screen.queryByRole('button', { name: ptBR.sync.syncNow })).toBeNull()
      expect(screen.queryByRole('button', { name: ptBR.home.signOut })).toBeNull()
      expect(screen.getByRole('navigation')).toBeTruthy()
    })
  })

  test('the sync bar and Sair are on Ajustes only', async () => {
    const { geo } = await renderReady()
    const syncBarShown = () => screen.queryByRole('button', { name: ptBR.sync.syncNow }) !== null
    const statusShown = () => screen.queryByRole('status') !== null
    const signOutShown = () => screen.queryByRole('button', { name: ptBR.home.signOut }) !== null

    expect([syncBarShown(), statusShown(), signOutShown()]).toEqual([false, false, false])

    click(ptBR.nav.settings)
    expect([syncBarShown(), statusShown(), signOutShown()]).toEqual([true, true, true])

    click(ptBR.nav.projects)
    click(ptBR.projects.newProject)
    expect(newProjectHeading()).toBeTruthy()
    expect([syncBarShown(), statusShown(), signOutShown()]).toEqual([false, false, false])
    back()

    await openProject()
    expect([syncBarShown(), statusShown(), signOutShown()]).toEqual([false, false, false])

    click(ptBR.nav.list)
    await screen.findByText('Isca 2')
    expect([syncBarShown(), statusShown(), signOutShown()]).toEqual([false, false, false])

    // New site is the map's mode: its only status is the crosshair hint.
    click(ptBR.sites.newSite)
    act(() => geo.emit({ latitude: -27.3, longitude: -49.3, accuracyM: 6 }))
    expect(newSiteHeading()).toBeTruthy()
    expect([syncBarShown(), signOutShown()]).toEqual([false, false])
    expect(screen.getByRole('status').textContent).toBe(ptBR.map.aimHint)
  })
})

describe('install banner', () => {
  const states: [string, SessionSnapshot, () => ReturnType<typeof createFakeLocalSession>][] = [
    ['the sign-in screen', { status: 'signedOut', notice: null }, () => localIn('none')],
    ['session loading', { status: 'loading' }, () => localIn('none')],
    ['local session opening', SIGNED_IN, () => localIn('opening')],
    ['the home screen', SIGNED_IN, () => createReadyLocalSession().local],
  ]

  test.each(states)('shows on %s when not installed', (_name, session, local) => {
    renderApp(session, local(), false)

    expect(screen.getByText(ptBR.installBanner)).toBeTruthy()
  })

  test.each(states)('does not show on %s when installed', (_name, session, local) => {
    renderApp(session, local(), true)

    expect(screen.queryByText(ptBR.installBanner)).toBeNull()
  })
})
