import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import type { BaitSiteEventType } from '../core/baitSiteStateMachine'
import { createFakeLocalStore } from '../core/fakeLocalStore'
import { toHistoryInstant, type HistoryInstant } from '../core/historyOrder'
import { createProjectViewCache } from '../core/localMerge'
import type { LocalBaitSite, LocalEvent, LocalStore, QueuePayload } from '../core/localStore'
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
  render(<ProjectScreen view={createProjectViewCache(store)(P)} local={session} onOpenSite={onOpenSite} />)
  return { local: session, onOpenSite }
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

test('loading, then the project name as the title', async () => {
  await setup(confirmedProject)

  expect(screen.getByText(ptBR.sites.loading)).toBeTruthy()
  expect(await screen.findByRole('heading', { name: 'Apiário' })).toBeTruthy()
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

    expect(await screen.findByRole('heading', { name: 'Offline' })).toBeTruthy()
    expect(screen.queryByText(ptBR.sites.projectRejected)).toBeNull()
  })
})
