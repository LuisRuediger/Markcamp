import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { BaitSiteEventType } from '../core/baitSiteStateMachine'
import { createFakeLocalStore } from '../core/fakeLocalStore'
import { toHistoryInstant, type HistoryInstant } from '../core/historyOrder'
import { createProjectViewCache } from '../core/localMerge'
import type { LocalBaitSite, LocalEvent, LocalSpecies, LocalStore, QueuePayload } from '../core/localStore'
import { createFakeLocalSession } from './fakeLocalSession'
import { ptBR } from './i18n/pt-BR'
import ProjectScreen from './ProjectScreen'

const P = 'p-1'
const REJECTION = { status: 409, code: 'INVALID_EVENT_SEQUENCE' } as const

/** A local date and time as a history instant: the expected texts hold in any time zone. */
function local(month: number, day: number, hour = 10, minute = 0): HistoryInstant {
  const instant = toHistoryInstant(new Date(2026, month - 1, day, hour, minute).toISOString())
  if (instant === null) throw new Error('not an instant')
  return instant
}

function site(id: string, name: string): LocalBaitSite {
  return { id, projectId: P, name, latitude: -27.1, longitude: -49.1, locationAccuracyM: 5, createdAt: '2026-11-01T12:00:00Z' }
}

function event(id: string, baitSiteId: string, type: BaitSiteEventType, occurredAt: HistoryInstant): LocalEvent {
  return { id, projectId: P, baitSiteId, type, occurredAt, speciesId: null, identifiedEventId: null, recordedAt: '2026-11-20T12:00:00Z' }
}

function createSite(baitSiteId: string, name: string, occurredAt: HistoryInstant): QueuePayload {
  return {
    kind: 'createBaitSite',
    projectId: P,
    baitSiteId,
    name,
    latitude: -27.2,
    longitude: -49.2,
    locationAccuracyM: 8,
    installation: { id: `${baitSiteId}-installed`, occurredAt },
  }
}

function recordEvent(baitSiteId: string, eventId: string, type: BaitSiteEventType, occurredAt: HistoryInstant): QueuePayload {
  return { kind: 'recordEvent', projectId: P, baitSiteId, eventId, type, occurredAt, speciesId: null, identifiedEventId: null }
}

async function confirmedProject(store: LocalStore, sites: LocalBaitSite[] = [], events: LocalEvent[] = []) {
  await store.replaceProjects([{ id: P, name: 'Apiário', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' }])
  await store.replaceProjectSnapshot(P, { baitSites: sites, events, species: [] })
}

async function rejected(store: LocalStore, payload: QueuePayload): Promise<number> {
  const item = await store.enqueue(payload)
  await store.markRejected(item.seq, REJECTION)
  return item.seq
}

async function setup(prepare: (store: LocalStore) => Promise<void> = async () => {}) {
  const store = createFakeLocalStore()
  await prepare(store)
  const session = createFakeLocalSession()
  const onOpenSite = vi.fn<(baitSiteId: string) => void>()
  const view = createProjectViewCache(store)(P)
  const rendered = render(<ProjectScreen view={view} local={session} onOpenSite={onOpenSite} />)
  return { store, view, local: session, onOpenSite, unmount: rendered.unmount }
}

async function row(name: string): Promise<HTMLElement> {
  const item = (await screen.findByText(name)).closest('li')
  if (item === null) throw new Error(`no row for ${name}`)
  return item
}

function rowTexts(): string[] {
  return within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '')
}

test('loading, then the project line as the title', async () => {
  await setup(confirmedProject)

  expect(screen.getByText(ptBR.sites.loading)).toBeTruthy()
  expect(await screen.findByRole('heading', { level: 1, name: 'Apiário · 0 iscas' })).toBeTruthy()
})

test("rows in the view's order with name, status and since when (the last record that changed it)", async () => {
  await setup(async (store) => {
    // Names in the opposite order of the ids: the screen keeps the id order.
    await confirmedProject(
      store,
      [site('s-1', 'Zeta'), site('s-2', 'Alfa')],
      [
        event('e-1', 's-1', 'INSTALLED', local(11, 3)),
        event('e-2', 's-2', 'INSTALLED', local(11, 4)),
        event('e-3', 's-2', 'ACTIVITY', local(11, 9)),
        event('e-4', 's-2', 'CAPTURED', local(11, 10)),
        // Changes no status: "desde" stays on the capture's date (decision AA12 of slice F5-2a).
        event('e-5', 's-2', 'INSPECTED', local(11, 11)),
      ],
    )
    await store.enqueue(createSite('s-3', 'Isca nova', local(11, 12)))
  })

  await screen.findByText('Isca nova')
  // No "aguardando envio" on the queued site: that shows only in Ajustes (AA11).
  expect(rowTexts()).toEqual([
    'Zeta Armada · desde 03/11',
    'Alfa Capturada · desde 10/11',
    'Isca nova Armada · desde 12/11',
  ])
})

test('a site with no event left shows its status, no date and no pending mark', async () => {
  await setup(async (store) => {
    await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 3))])
    await store.enqueue({ kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-1' })
  })

  expect((await row('Isca 1')).textContent).toBe('Isca 1 Vazia')
})

test('a confirmed site with a pending event: its status and date, no pending mark (AA11)', async () => {
  await setup(async (store) => {
    await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 3))])
    await store.enqueue(recordEvent('s-1', 'e-2', 'ACTIVITY', local(11, 5)))
  })

  expect((await row('Isca 1')).textContent).toBe('Isca 1 Com atividade · desde 05/11')
})

// One component with the stack panel's rows (decision HH1 of slice F5-3a).
test('(h1) a row is one button named by the name and the summary, the status mark in it; it opens the site', async () => {
  const { onOpenSite } = await setup(async (store) => {
    await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 3))])
  })

  const item = await row('Isca 1')
  const button = within(item).getByRole('button', { name: 'Isca 1 Armada · desde 03/11' })
  expect(within(item).getAllByRole('button')).toEqual([button])
  expect(button.classList.contains('site-row')).toBe(true)
  const mark = item.querySelector('.status-mark')
  expect(mark?.classList.contains('status-mark--armed')).toBe(true)
  expect(button.contains(mark)).toBe(true)

  fireEvent.click(button)

  expect(onOpenSite).toHaveBeenCalledExactlyOnceWith('s-1')
})

describe('rejected site', () => {
  test('createBaitSite: its text', async () => {
    await setup(async (store) => {
      await confirmedProject(store)
      await rejected(store, createSite('s-1', 'Isca 1', local(11, 12)))
    })

    const item = await row('Isca 1')
    expect(within(item).getByText(ptBR.sites.rejectedSite)).toBeTruthy()
  })

  test('recordEvent: names the type and the local date and time', async () => {
    await setup(async (store) => {
      await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 3))])
      await rejected(store, recordEvent('s-1', 'e-2', 'ACTIVITY', local(11, 12, 15, 30)))
    })

    const item = await row('Isca 1')
    expect(within(item).getByText('Não foi possível salvar: Atividade de 12/11, 15:30.')).toBeTruthy()
  })

  test('voidEvent of a confirmed event: names that event', async () => {
    await setup(async (store) => {
      await confirmedProject(
        store,
        [site('s-1', 'Isca 1')],
        [event('e-1', 's-1', 'INSTALLED', local(11, 3)), event('e-2', 's-1', 'CAPTURED', local(11, 13, 8, 5))],
      )
      await rejected(store, { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-2' })
    })

    expect(within(await row('Isca 1')).getByText('Não foi possível apagar: Captura de 13/11, 08:05.')).toBeTruthy()
  })

  test('an event that is nowhere: the generic text', async () => {
    await setup(async (store) => {
      await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 3))])
      await rejected(store, { kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-gone' })
    })

    expect(within(await row('Isca 1')).getByText(ptBR.sites.rejectedUnknown)).toBeTruthy()
  })

  test("Tentar de novo calls retry with the item's seq", async () => {
    let seq = 0
    const { local: session } = await setup(async (store) => {
      await confirmedProject(store)
      await store.enqueue({ kind: 'createProject', projectId: 'p-other', name: 'Earlier' })
      seq = await rejected(store, createSite('s-1', 'Isca 1', local(11, 12)))
    })

    fireEvent.click(within(await row('Isca 1')).getByRole('button', { name: ptBR.retry }))

    expect(session.retry).toHaveBeenCalledExactlyOnceWith(seq)
    expect(seq).toBeGreaterThan(1)
  })

  // The site panel's box, without its hint (decision HH3 of slice F5-3a).
  test("(h2) the site panel's box, in the site's li beside its button, without the panel's hint", async () => {
    await setup(async (store) => {
      await confirmedProject(store)
      await rejected(store, createSite('s-1', 'Isca 1', local(11, 12)))
    })

    const item = await row('Isca 1')
    const box = within(item).getByText(ptBR.sites.rejectedSite).parentElement
    if (box === null) throw new Error('no rejection box')
    expect(box.classList.contains('alert-box')).toBe(true)
    expect(box.classList.contains('alert-box--actions')).toBe(true)
    expect(item.contains(box)).toBe(true)
    const rowButton = within(item).getByRole('button', { name: 'Isca 1 Armada · desde 12/11' })
    expect(rowButton.contains(box)).toBe(false)
    expect(within(box).getAllByRole('button').map((button) => button.textContent)).toEqual([ptBR.retry, ptBR.projects.discard])
    expect(screen.queryByText(ptBR.map.panelRejectionHint)).toBeNull()
  })

  test('Descartar needs the confirmation, then calls discard with the seq', async () => {
    let seq = 0
    const { local: session } = await setup(async (store) => {
      await confirmedProject(store)
      seq = await rejected(store, createSite('s-1', 'Isca 1', local(11, 12)))
    })
    const item = await row('Isca 1')

    fireEvent.click(within(item).getByRole('button', { name: ptBR.projects.discard }))
    expect(session.discard).not.toHaveBeenCalled()
    fireEvent.click(within(item).getByRole('button', { name: ptBR.projects.confirmDiscard }))

    expect(session.discard).toHaveBeenCalledExactlyOnceWith(seq)
  })
})

test('a project that is gone: "Projeto não encontrado", nothing else', async () => {
  await setup()

  expect(await screen.findByRole('heading', { name: ptBR.sites.projectNotFound })).toBeTruthy()
  expect(screen.queryByText(ptBR.sites.empty)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

test('an empty project: "Nenhum ponto ainda" and no list', async () => {
  await setup(confirmedProject)

  expect(await screen.findByText(ptBR.sites.empty)).toBeTruthy()
  expect(screen.queryByRole('list')).toBeNull()
})

// "Voltar" and "Novo ponto" moved to the bottom bar (decision R7 of slice F4-1): BottomNav.test.tsx.
describe('no Voltar and no Novo ponto', () => {
  test('a project with sites: neither button', async () => {
    await setup(async (store) => {
      await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 3))])
    })
    await screen.findByText('Isca 1')

    expect(screen.queryByRole('button', { name: ptBR.nav.back })).toBeNull()
    expect(screen.queryByRole('button', { name: ptBR.sites.newSite })).toBeNull()
  })

  test('a rejected project: the text that says why', async () => {
    await setup(async (store) => {
      await rejected(store, { kind: 'createProject', projectId: P, name: 'Recusado' })
    })

    expect(await screen.findByText(ptBR.sites.projectRejected)).toBeTruthy()
  })

  // Before the list, so it is on the screen however long the list is (decision HH4 of slice F5-3a).
  test('(h3) a rejected project: its text in a box without buttons, before the list', async () => {
    await setup(async (store) => {
      await rejected(store, { kind: 'createProject', projectId: P, name: 'Recusado' })
      await store.enqueue(createSite('s-1', 'Isca 1', local(11, 12)))
    })

    const box = (await screen.findByText(ptBR.sites.projectRejected)).parentElement
    if (box === null) throw new Error('no box')
    expect(box.classList.contains('alert-box')).toBe(true)
    expect(box.classList.contains('alert-box--actions')).toBe(false)
    expect(within(box).queryAllByRole('button')).toEqual([])
    expect(box.compareDocumentPosition(screen.getByRole('list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('(h3) a rejected project with no site: the box before "Nenhum ponto ainda"', async () => {
    await setup(async (store) => {
      await rejected(store, { kind: 'createProject', projectId: P, name: 'Recusado' })
    })

    const box = (await screen.findByText(ptBR.sites.projectRejected)).parentElement
    if (box === null) throw new Error('no box')
    expect(box.classList.contains('alert-box')).toBe(true)
    expect(box.compareDocumentPosition(screen.getByText(ptBR.sites.empty)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('a project that is only pending: no rejected text', async () => {
    await setup(async (store) => {
      await store.enqueue({ kind: 'createProject', projectId: P, name: 'Offline' })
    })

    expect(await screen.findByRole('heading', { level: 1, name: 'Offline · 0 iscas' })).toBeTruthy()
    expect(screen.queryByText(ptBR.sites.projectRejected)).toBeNull()
  })
})

// The Lista to post (slice F5-3b): the map's header card, the project's numbers, the filter.
describe('header, numbers and filter (slice F5-3b)', () => {
  const SPECIES: LocalSpecies[] = [
    { id: 'sp-jatai', commonName: 'Jataí', scientificName: 'Tetragonisca angustula' },
    { id: 'sp-manda', commonName: 'Mandaçaia', scientificName: 'Melipona quadrifasciata' },
  ]

  function captured(id: string, baitSiteId: string, occurredAt: HistoryInstant, speciesId: string | null = null): LocalEvent {
    return { ...event(id, baitSiteId, 'CAPTURED', occurredAt), speciesId }
  }

  /**
   * Five sites, names against the id order: Zeta armed; Alfa captured (Mandaçaia); Beta empty
   * (a capture with no species, collected); Gama lost (Jataí); Delta armed again after a
   * collected Jataí capture. Installed 4 (not Beta), captures 4.
   */
  async function fiveSites(store: LocalStore) {
    await store.replaceProjects([{ id: P, name: 'Apiário', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' }])
    await store.replaceProjectSnapshot(P, {
      baitSites: [site('s-1', 'Zeta'), site('s-2', 'Alfa'), site('s-3', 'Beta'), site('s-4', 'Gama'), site('s-5', 'Delta')],
      events: [
        event('a-1', 's-1', 'INSTALLED', local(11, 1)),
        event('b-1', 's-2', 'INSTALLED', local(11, 1)),
        captured('b-2', 's-2', local(11, 2), 'sp-manda'),
        event('c-1', 's-3', 'INSTALLED', local(11, 1)),
        captured('c-2', 's-3', local(11, 2)),
        event('c-3', 's-3', 'COLLECTED', local(11, 3)),
        event('d-1', 's-4', 'INSTALLED', local(11, 1)),
        captured('d-2', 's-4', local(11, 2), 'sp-jatai'),
        event('d-3', 's-4', 'LOST', local(11, 3)),
        event('e-1', 's-5', 'INSTALLED', local(11, 1)),
        captured('e-2', 's-5', local(11, 2), 'sp-jatai'),
        event('e-3', 's-5', 'COLLECTED', local(11, 3)),
        event('e-4', 's-5', 'INSTALLED', local(11, 4)),
      ],
      species: SPECIES,
    })
  }

  const filterButton = () => screen.getByRole('button', { name: /^Filtrar iscas/ })
  const dialog = () => screen.queryByRole('dialog', { name: ptBR.sites.filterTitle })
  const rowNames = () =>
    within(screen.getByRole('list')).getAllByRole('listitem').map((item) => item.querySelector('.site-row__name')?.textContent)

  function stats() {
    const region = screen.getByRole('region', { name: ptBR.sites.statsLabel })
    return {
      terms: within(region).getAllByRole('term').map((term) => term.textContent),
      numbers: within(region).getAllByRole('definition').map((definition) => definition.textContent),
      species: region.querySelector('.project-stats__species')?.textContent ?? null,
    }
  }

  function openFilter(): HTMLElement {
    fireEvent.click(filterButton())
    const found = dialog()
    if (found === null) throw new Error('no dialog')
    return found
  }

  function choose(name: string) {
    fireEvent.click(within(openFilter()).getByRole('button', { name }))
  }

  test('(j1) the h1 is the project line; "MarkCamp" is on screen, not a heading', async () => {
    await setup(fiveSites)

    expect(await screen.findByRole('heading', { level: 1, name: 'Apiário · 5 iscas' })).toBeTruthy()
    expect(screen.getByText(ptBR.appTitle).tagName).toBe('P')
    expect(screen.queryByRole('heading', { name: ptBR.appTitle })).toBeNull()
  })

  test("(j2) the numbers: in the field, captures, by species; the same with a filter (II9)", async () => {
    await setup(fiveSites)
    await screen.findByText('Zeta')
    const expected = {
      terms: ['instaladas', 'capturas'],
      numbers: ['4', '4'],
      species: 'Jataí 2 · Mandaçaia 1 · sem espécie 1',
    }

    expect(stats()).toEqual(expected)
    expect(screen.getByText('sem espécie 1').classList.contains('project-stats__no-species')).toBe(true)

    choose('Capturadas 1')

    expect(rowNames()).toEqual(['Alfa'])
    expect(stats()).toEqual(expected)
  })

  test('one of each: the singular labels', async () => {
    await setup(async (store) => {
      await confirmedProject(store, [site('s-1', 'Isca 1')], [event('e-1', 's-1', 'INSTALLED', local(11, 1)), captured('e-2', 's-1', local(11, 2))])
    })
    await screen.findByText('Isca 1')

    expect(stats()).toEqual({ terms: ['instalada', 'captura'], numbers: ['1', '1'], species: 'sem espécie 1' })
  })

  test('(j3) the button opens "Mostrar iscas": Todas first and pressed, then each status with its count; none with 0', async () => {
    await setup(fiveSites)
    await screen.findByText('Zeta')
    expect(filterButton().getAttribute('aria-label')).toBe(ptBR.sites.filter)
    expect(filterButton().getAttribute('aria-haspopup')).toBe('dialog')
    expect(filterButton().getAttribute('aria-expanded')).toBe('false')

    const panel = openFilter()

    expect(panel.getAttribute('aria-modal')).toBe('true')
    expect(filterButton().getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: ptBR.sites.filterTitle }))
    const options = within(panel)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
    // No "Com atividade": no site has that status.
    expect(options.map((button) => button.textContent)).toEqual(['Todas 5', 'Armadas 2', 'Capturadas 1', 'Perdidas 1', 'Vazias 1'])
    expect(options.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false'])
  })

  test("(j4) Capturadas: the panel closes, only those sites in the view's order, the button and the line say it; Limpar filtro brings all back", async () => {
    await setup(async (store) => {
      await confirmedProject(
        store,
        // Names against the id order: the filtered list keeps the view's order.
        [site('s-1', 'Zeta'), site('s-2', 'Alfa'), site('s-3', 'Beta')],
        [
          event('a-1', 's-1', 'INSTALLED', local(11, 1)),
          captured('a-2', 's-1', local(11, 2)),
          event('b-1', 's-2', 'INSTALLED', local(11, 1)),
          event('c-1', 's-3', 'INSTALLED', local(11, 1)),
          captured('c-2', 's-3', local(11, 2)),
        ],
      )
    })
    await screen.findByText('Zeta')
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    choose('Capturadas 2')

    expect(dialog()).toBeNull()
    expect(rowNames()).toEqual(['Zeta', 'Beta'])
    expect(filterButton().getAttribute('aria-label')).toBe('Filtrar iscas: Capturadas')
    expect(filterButton().classList.contains('filter-button--active')).toBe(true)
    expect(filterButton().querySelector('.filter-button__dot')?.classList.contains('status-mark--captured')).toBe(true)
    expect(document.activeElement).toBe(filterButton())
    const line = screen.getByRole('heading', { level: 2, name: 'Capturadas · 2' })
    expect(line.compareDocumentPosition(screen.getByRole('list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: ptBR.sites.clearFilterLabel }))

    expect(rowNames()).toEqual(['Zeta', 'Alfa', 'Beta'])
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(screen.queryByRole('button', { name: ptBR.sites.clearFilterLabel })).toBeNull()
    expect(filterButton().getAttribute('aria-label')).toBe(ptBR.sites.filter)
    expect(filterButton().querySelector('.filter-button__dot')).toBeNull()
    expect(document.activeElement).toBe(filterButton())
  })

  test.each<[string, (panel: HTMLElement) => void]>([
    ['the X', (panel) => fireEvent.click(within(panel).getByRole('button', { name: ptBR.sites.filterClose }))],
    ['Escape', (panel) => fireEvent.keyDown(within(panel).getByRole('heading', { name: ptBR.sites.filterTitle }), { key: 'Escape' })],
    [
      'the backdrop',
      () => {
        const backdrop = document.querySelector('.filter-backdrop')
        if (backdrop === null) throw new Error('no backdrop')
        expect(backdrop.getAttribute('aria-hidden')).toBe('true')
        fireEvent.click(backdrop)
      },
    ],
  ])('(j5) %s closes the panel, the filter unchanged, the focus back on the button', async (_name, close) => {
    await setup(fiveSites)
    await screen.findByText('Zeta')
    choose('Perdidas 1')

    close(openFilter())

    expect(dialog()).toBeNull()
    expect(document.querySelector('.filter-backdrop')).toBeNull()
    expect(filterButton().getAttribute('aria-label')).toBe('Filtrar iscas: Perdidas')
    expect(filterButton().getAttribute('aria-expanded')).toBe('false')
    expect(rowNames()).toEqual(['Gama'])
    expect(document.activeElement).toBe(filterButton())
  })

  test('(j6) a site with an invalid history shows under Todas only', async () => {
    await setup(async (store) => {
      await confirmedProject(
        store,
        [site('s-1', 'Isca 1'), site('s-2', 'Quebrada')],
        [event('a-1', 's-1', 'INSTALLED', local(11, 1)), event('b-1', 's-2', 'INSTALLED', local(11, 1)), event('b-2', 's-2', 'LOST', local(11, 2))],
      )
    })
    await screen.findByText('Quebrada')
    expect(rowNames()).toEqual(['Isca 1', 'Quebrada'])

    const options = within(openFilter())
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
    expect(options.map((button) => button.textContent)).toEqual(['Todas 2', 'Armadas 1'])
    fireEvent.click(options[1] as HTMLElement)

    expect(rowNames()).toEqual(['Isca 1'])
  })

  test("(j7) the chosen status's count drops to 0: still in the panel, and the list says so", async () => {
    const { store } = await setup(async (store) => {
      await confirmedProject(store, [site('s-1', 'Isca 1')], [event('a-1', 's-1', 'INSTALLED', local(11, 1)), captured('a-2', 's-1', local(11, 2))])
    })
    await screen.findByText('Isca 1')
    choose('Capturadas 1')
    expect(rowNames()).toEqual(['Isca 1'])

    // A sync: the capture was collected on another phone.
    await act(async () => {
      await store.replaceProjectSnapshot(P, {
        baitSites: [site('s-1', 'Isca 1')],
        events: [event('a-1', 's-1', 'INSTALLED', local(11, 1)), captured('a-2', 's-1', local(11, 2)), event('a-3', 's-1', 'COLLECTED', local(11, 3))],
        species: [],
      })
    })

    expect(await screen.findByText(ptBR.sites.filterEmpty)).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Capturadas · 0' })).toBeTruthy()
    const options = within(openFilter())
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
    expect(options.map((button) => [button.textContent, button.getAttribute('aria-pressed')])).toEqual([
      ['Todas 1', 'false'],
      ['Capturadas 0', 'true'],
      ['Vazias 1', 'false'],
    ])
  })

  test('(j8) the Lista opened again: Todas', async () => {
    const { view, local: session, onOpenSite, unmount } = await setup(fiveSites)
    await screen.findByText('Zeta')
    choose('Perdidas 1')
    expect(rowNames()).toEqual(['Gama'])

    unmount()
    render(<ProjectScreen view={view} local={session} onOpenSite={onOpenSite} />)

    expect(filterButton().getAttribute('aria-label')).toBe(ptBR.sites.filter)
    expect(rowNames()).toEqual(['Zeta', 'Alfa', 'Beta', 'Gama', 'Delta'])
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })

  test('(j9) a project with no site: the filter button is there, its panel has only "Todas 0"; the numbers at 0, no species line', async () => {
    await setup(confirmedProject)

    expect(await screen.findByText(ptBR.sites.empty)).toBeTruthy()
    expect(stats()).toEqual({ terms: ['instaladas', 'capturas'], numbers: ['0', '0'], species: null })
    expect(filterButton().getAttribute('aria-label')).toBe(ptBR.sites.filter)

    const panel = openFilter()

    const options = within(panel)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
    expect(options.map((button) => button.textContent)).toEqual(['Todas 0'])
    expect(options.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true'])
  })
})

describe('motion (slice F5-3c)', () => {
  /** A matchMedia where only "(prefers-reduced-motion: no-preference)" matches: motion allowed. */
  function allowMotion() {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media === '(prefers-reduced-motion: no-preference)',
      addEventListener() {},
      removeEventListener() {},
    }))
  }

  /** An IntersectionObserver the test drives, for useScrolledUnder's sentinel. */
  class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = []
    readonly observed: Element[] = []
    private readonly callback: IntersectionObserverCallback
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback
      FakeIntersectionObserver.instances.push(this)
    }
    observe(element: Element) {
      this.observed.push(element)
    }
    disconnect() {}
    report(isIntersecting: boolean) {
      const entry = { isIntersecting, target: this.observed[0] } as IntersectionObserverEntry
      act(() => this.callback([entry], this as unknown as IntersectionObserver))
    }
  }

  afterEach(() => {
    FakeIntersectionObserver.instances = []
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  /** Twelve sites, "Isca 1" to "Isca 12": 3, 6, 9 and 12 captured, the others armed. */
  async function twelveSites(store: LocalStore) {
    const ids = Array.from({ length: 12 }, (_, index) => index + 1)
    await confirmedProject(
      store,
      ids.map((n) => site(`s-${String(n).padStart(2, '0')}`, `Isca ${n}`)),
      ids.flatMap((n) => {
        const id = `s-${String(n).padStart(2, '0')}`
        const installed = event(`${id}-a`, id, 'INSTALLED', local(11, 1))
        return n % 3 === 0 ? [installed, event(`${id}-b`, id, 'CAPTURED', local(11, 2))] : [installed]
      }),
    )
  }

  const filterButton = () => screen.getByRole('button', { name: /^Filtrar iscas/ })
  const dialog = () => screen.queryByRole('dialog', { name: ptBR.sites.filterTitle })
  const backdrop = () => document.querySelector('.filter-backdrop')
  // The site list by its class: the open panel has a list too.
  function siteList(): HTMLElement {
    const list = document.querySelector<HTMLElement>('.site-list')
    if (list === null) throw new Error('no site list')
    return list
  }
  const rowNames = () => within(siteList()).getAllByRole('listitem').map((item) => item.querySelector('.site-row__name')?.textContent)

  /**
   * The panel's slide has ended. Not fireEvent.animationEnd: jsdom has no AnimationEvent, so
   * React listens to the prefixed webkitAnimationEnd there (it listens to animationend in a
   * browser that has AnimationEvent).
   */
  function slideEnded(element: Element) {
    fireEvent(element, new Event('webkitAnimationEnd', { bubbles: true }))
  }

  function openFilter(): HTMLElement {
    fireEvent.click(filterButton())
    const found = dialog()
    if (found === null) throw new Error('no dialog')
    return found
  }

  function closeButton(panel: HTMLElement): HTMLElement {
    return within(panel).getByRole('button', { name: ptBR.sites.filterClose })
  }

  const ALL_TWELVE = Array.from({ length: 12 }, (_, index) => `Isca ${index + 1}`)

  test('(m1) motion allowed: the X slides the panel out first; it is gone at animationend, the focus back on the button', async () => {
    allowMotion()
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const panel = openFilter()

    fireEvent.click(closeButton(panel))

    expect(dialog()).toBe(panel)
    expect(panel.classList.contains('filter-panel--closing')).toBe(true)
    expect(backdrop()?.classList.contains('filter-backdrop--closing')).toBe(true)
    expect(filterButton().getAttribute('aria-expanded')).toBe('true')

    slideEnded(panel)

    expect(dialog()).toBeNull()
    expect(backdrop()).toBeNull()
    expect(filterButton().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(filterButton())
  })

  test("(m1) an animationend from inside the panel does not close it", async () => {
    allowMotion()
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const panel = openFilter()
    fireEvent.click(closeButton(panel))

    slideEnded(within(panel).getByRole('heading', { name: ptBR.sites.filterTitle }))

    expect(dialog()).toBe(panel)
  })

  test('(m2) the chosen filter is applied once the panel is gone, not under it', async () => {
    allowMotion()
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const panel = openFilter()

    fireEvent.click(within(panel).getByRole('button', { name: 'Capturadas 4' }))

    expect(dialog()).toBe(panel)
    expect(rowNames()).toEqual(ALL_TWELVE)
    expect(document.querySelector('.list-filter')).toBeNull()
    expect(filterButton().getAttribute('aria-label')).toBe(ptBR.sites.filter)

    slideEnded(panel)

    expect(dialog()).toBeNull()
    expect(rowNames()).toEqual(['Isca 3', 'Isca 6', 'Isca 9', 'Isca 12'])
    expect(screen.getByRole('heading', { level: 2, name: 'Capturadas · 4' })).toBeTruthy()
    expect(document.activeElement).toBe(filterButton())
  })

  test('(m3) no animationend: the panel is gone after 300 ms anyway, the filter applied', async () => {
    allowMotion()
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    vi.useFakeTimers()
    const panel = openFilter()

    fireEvent.click(within(panel).getByRole('button', { name: 'Capturadas 4' }))
    act(() => vi.advanceTimersByTime(299))

    expect(dialog()).toBe(panel)
    expect(rowNames()).toEqual(ALL_TWELVE)

    act(() => vi.advanceTimersByTime(1))

    expect(dialog()).toBeNull()
    expect(rowNames()).toEqual(['Isca 3', 'Isca 6', 'Isca 9', 'Isca 12'])
    expect(document.activeElement).toBe(filterButton())
  })

  test('(m4) while sliding out, the backdrop, Escape and the options do nothing; the close runs once', async () => {
    allowMotion()
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    vi.useFakeTimers()
    const focus = vi.spyOn(filterButton(), 'focus')
    const panel = openFilter()

    fireEvent.click(within(panel).getByRole('button', { name: 'Capturadas 4' }))
    fireEvent.click(backdrop() as Element)
    fireEvent.keyDown(within(panel).getByRole('heading', { name: ptBR.sites.filterTitle }), { key: 'Escape' })
    fireEvent.click(within(panel).getByRole('button', { name: 'Armadas 8' }))

    expect(dialog()).toBe(panel)
    expect(panel.classList.contains('filter-panel--closing')).toBe(true)
    expect(rowNames()).toEqual(ALL_TWELVE)
    expect(focus).not.toHaveBeenCalled()

    slideEnded(panel)
    act(() => vi.advanceTimersByTime(1000))

    expect(dialog()).toBeNull()
    expect(rowNames()).toEqual(['Isca 3', 'Isca 6', 'Isca 9', 'Isca 12'])
    expect(focus).toHaveBeenCalledTimes(1)
  })

  test('(m5) no matchMedia (jsdom): the X closes at once, never sliding out', async () => {
    expect(typeof window.matchMedia).toBe('undefined')
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const panel = openFilter()

    fireEvent.click(closeButton(panel))

    expect(dialog()).toBeNull()
    expect(backdrop()).toBeNull()
    expect(panel.classList.contains('filter-panel--closing')).toBe(false)
    expect(document.activeElement).toBe(filterButton())
  })

  test('(m6) the rows cascade in only after a filter change: a new list each time, each row its step, capped at 8', async () => {
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const opened = siteList()
    expect(opened.classList.contains('site-list--enter')).toBe(false)

    fireEvent.click(within(openFilter()).getByRole('button', { name: 'Capturadas 4' }))

    const captured = siteList()
    expect(captured).not.toBe(opened)
    expect(captured.classList.contains('site-list--enter')).toBe(true)
    expect(within(captured).getAllByRole('listitem').map((item) => item.style.getPropertyValue('--i'))).toEqual(['0', '1', '2', '3'])

    fireEvent.click(screen.getByRole('button', { name: ptBR.sites.clearFilterLabel }))

    const all = siteList()
    expect(all).not.toBe(captured)
    expect(all.classList.contains('site-list--enter')).toBe(true)
    expect(within(all).getAllByRole('listitem').map((item) => item.style.getPropertyValue('--i'))).toEqual([
      '0', '1', '2', '3', '4', '5', '6', '7', '8', '8', '8', '8',
    ])
  })

  test('(m6) choosing the selected filter again: the same list, no cascade', async () => {
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const opened = siteList()

    fireEvent.click(within(openFilter()).getByRole('button', { name: 'Todas 12' }))

    expect(siteList()).toBe(opened)
    expect(opened.classList.contains('site-list--enter')).toBe(false)
  })

  test('(m7) Capturadas swapped for Armadas: a new dot and a new filter line', async () => {
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    fireEvent.click(within(openFilter()).getByRole('button', { name: 'Capturadas 4' }))
    const dot = filterButton().querySelector('.filter-button__dot')
    const line = document.querySelector('.list-filter')
    expect(dot?.classList.contains('status-mark--captured')).toBe(true)
    expect(line).not.toBeNull()

    fireEvent.click(within(openFilter()).getByRole('button', { name: 'Armadas 8' }))

    const nextDot = filterButton().querySelector('.filter-button__dot')
    const nextLine = document.querySelector('.list-filter')
    expect(nextDot?.classList.contains('status-mark--armed')).toBe(true)
    expect(nextDot).not.toBe(dot)
    expect(nextLine?.textContent).toContain('Armadas · 8')
    expect(nextLine).not.toBe(line)
  })

  test('(m8) the sentinel: first in the main, hidden; while it is out of the viewport the top is --under', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    await setup(twelveSites)
    await screen.findByText('Isca 1')
    const sentinel = screen.getByRole('main').firstElementChild
    const top = document.querySelector('.project-top')
    const observer = FakeIntersectionObserver.instances[0]
    if (observer === undefined || top === null) throw new Error('no observer or no top')

    expect(sentinel?.classList.contains('project-top__sentinel')).toBe(true)
    expect(sentinel?.getAttribute('aria-hidden')).toBe('true')
    expect(observer.observed).toEqual([sentinel])
    expect(top.classList.contains('project-top--under')).toBe(false)

    observer.report(false)
    expect(top.classList.contains('project-top--under')).toBe(true)

    observer.report(true)
    expect(top.classList.contains('project-top--under')).toBe(false)
  })
})
