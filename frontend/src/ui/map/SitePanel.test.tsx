import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { describe, expect, test, vi, type MockInstance } from 'vitest'
import type { RecordableType } from '../../core/baitSiteRules'
import type { BaitSiteEventType } from '../../core/baitSiteStateMachine'
import { createFakeLocalStore } from '../../core/fakeLocalStore'
import { toHistoryInstant, type HistoryInstant } from '../../core/historyOrder'
import type { SequenceRefusal } from '../../core/baitSiteRules'
import {
  createLocalCommands,
  type CommandOutcome,
  type DateOutcome,
  type LocalCommands,
  type RecordOutcome,
} from '../../core/localCommands'
import { createProjectViewCache, type ProjectView } from '../../core/localMerge'
import type { LocalBaitSite, LocalEvent, LocalSpecies, LocalStore, Observable, QueuePayload } from '../../core/localStore'
import { createFakeLocalSession } from '../fakeLocalSession'
import { ptBR } from '../i18n/pt-BR'
import SitePanel from './SitePanel'

// The site panel over the map (slices F4-7 and F5-2a), rendered alone over the real merged view
// of a fake store: a small harness reads the view and gives the panel the site as the map screen
// does, so a write that reaches the store shows on the panel. The cases of the deleted Site
// screen's test (slice F3-3) moved here, to the panel's full history, and those of the deleted
// Record screen's test (slice F3-3a) to the panel's form (slice F5-2b).

const P = 'p-1'
const REJECTION = { status: 409, code: 'INVALID_EVENT_SEQUENCE' } as const
const JATAI: LocalSpecies = { id: 'sp-jatai', scientificName: 'Tetragonisca angustula', commonName: 'Jataí' }
const MANDACAIA: LocalSpecies = { id: 'sp-mandacaia', scientificName: 'Melipona quadrifasciata', commonName: 'Mandaçaia' }
const BORA: LocalSpecies = { id: 'sp-bora', scientificName: 'Tetragona clavipes', commonName: 'Borá' }
// Out of order on purpose: the picker orders by common name.
const SPECIES: LocalSpecies[] = [MANDACAIA, JATAI, BORA]

/** A local date and time as a history instant: the expected texts hold in any time zone. */
function local(month: number, day: number, hour = 10, minute = 0): HistoryInstant {
  const instant = toHistoryInstant(new Date(2026, month - 1, day, hour, minute).toISOString())
  if (instant === null) throw new Error('not an instant')
  return instant
}

function site(id: string, name: string): LocalBaitSite {
  return { id, projectId: P, name, latitude: -27.1, longitude: -49.1, locationAccuracyM: 5, createdAt: '2026-11-01T12:00:00Z' }
}

function event(id: string, type: BaitSiteEventType, occurredAt: HistoryInstant, speciesId: string | null = null): LocalEvent {
  return { id, projectId: P, baitSiteId: 's-1', type, occurredAt, speciesId, identifiedEventId: null, recordedAt: '2026-11-20T12:00:00Z' }
}

function identified(id: string, captureId: string, speciesId: string, occurredAt: HistoryInstant): LocalEvent {
  return { ...event(id, 'IDENTIFIED', occurredAt, speciesId), identifiedEventId: captureId }
}

function recordEvent(eventId: string, type: BaitSiteEventType, occurredAt: HistoryInstant): QueuePayload {
  return { kind: 'recordEvent', projectId: P, baitSiteId: 's-1', eventId, type, occurredAt, speciesId: null, identifiedEventId: null }
}

/** recordEvent's refusal (decision DD3 of slice F5-2b), without a reason or with one. */
const PLAIN_REFUSAL: SequenceRefusal = { kind: 'invalidSequence', reason: null }
const REFUSAL_BREAKS_LATER: SequenceRefusal = {
  kind: 'invalidSequence',
  reason: { kind: 'breaksLater', type: 'LOST', occurredAt: local(12, 2, 10, 15) },
}

/** Project "Apiário" with site s-1 "Isca 1" and these confirmed events. */
async function confirmedSite(store: LocalStore, events: LocalEvent[], species: LocalSpecies[] = [JATAI]) {
  await store.replaceProjects([{ id: P, name: 'Apiário', role: 'OWNER', createdAt: '2026-11-01T12:00:00Z' }])
  await store.replaceProjectSnapshot(P, { baitSites: [site('s-1', 'Isca 1')], events, species })
}

// INSTALLED 03/11, ACTIVITY 09/11, CAPTURED 10/11 (Jataí): status CAPTURED.
const CAPTURED_HISTORY = [
  event('e-1', 'INSTALLED', local(11, 3)),
  event('e-2', 'ACTIVITY', local(11, 9)),
  event('e-3', 'CAPTURED', local(11, 10), JATAI.id),
]

// Two cycles, a capture in each: INSTALLED 03/11, CAPTURED 04/11 (no species), COLLECTED 05/11,
// INSTALLED 06/11, CAPTURED 07/11 (Jataí). Status CAPTURED.
const TWO_CYCLES = [
  event('e-1', 'INSTALLED', local(11, 3)),
  event('e-2', 'CAPTURED', local(11, 4)),
  event('e-3', 'COLLECTED', local(11, 5)),
  event('e-4', 'INSTALLED', local(11, 6)),
  event('e-5', 'CAPTURED', local(11, 7), JATAI.id),
]

async function rejected(store: LocalStore, payload: QueuePayload): Promise<number> {
  const item = await store.enqueue(payload)
  await store.markRejected(item.seq, REJECTION)
  return item.seq
}

/** Site s-1 "Isca 1" created on this device, installed 03/11: queued, not confirmed. */
async function pendingSite(store: LocalStore) {
  await store.enqueue({
    kind: 'createBaitSite',
    projectId: P,
    baitSiteId: 's-1',
    name: 'Isca 1',
    latitude: -27.2,
    longitude: -49.2,
    locationAccuracyM: 8,
    installation: { id: 'e-1', occurredAt: local(11, 3) },
  })
}

/** A rejected project with site s-1 (installed 03/11) and a capture 04/11, both queued behind it. */
async function rejectedProject(store: LocalStore) {
  await rejected(store, { kind: 'createProject', projectId: P, name: 'Recusado' })
  await pendingSite(store)
  await store.enqueue(recordEvent('e-2', 'CAPTURED', local(11, 4)))
}

/** The real commands over the fake store: ids id-1, id-2…, the clock at 12/11 12:00 local by default. */
function realCommands(store: LocalStore, now = new Date(2026, 10, 12, 12, 0)) {
  let next = 0
  return createLocalCommands(
    {
      submit: async (payload) => {
        await store.enqueue(payload)
        return 'queued'
      },
    },
    { newId: () => `id-${++next}` },
    () => now,
  )
}

type PanelCommands = Pick<LocalCommands, 'voidEvent' | 'recordEvent'>

/** The map screen's part: the site of the current view, the panel keyed by it. */
function Harness({
  view,
  local: session,
  commands,
  onClose,
  onRecordingChange,
}: {
  view: Observable<ProjectView>
  local: ReturnType<typeof createFakeLocalSession>
  commands: PanelCommands
  onClose: () => void
  onRecordingChange: (recording: boolean) => void
}) {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  if (snapshot.status !== 'ready') return null
  const { project, baitSites, species } = snapshot.value
  const found = baitSites.find((candidate) => candidate.id === 's-1')
  if (project === null || found === undefined) return null
  return (
    <SitePanel
      key={found.id}
      projectId={P}
      site={found}
      project={project}
      species={species}
      local={session}
      commands={commands}
      onClose={onClose}
      onRecordingChange={onRecordingChange}
    />
  )
}

interface SetupOptions {
  /** The commands to use; by default voidEvent and recordEvent spies that resolve 'queued'. */
  commands?: (store: LocalStore) => PanelCommands
}

async function setup(prepare: (store: LocalStore) => Promise<void>, options: SetupOptions = {}) {
  const store = createFakeLocalStore()
  await prepare(store)
  const session = createFakeLocalSession()
  const voidEvent = vi.fn<LocalCommands['voidEvent']>(async () => 'queued')
  const recordEventSpy = vi.fn<LocalCommands['recordEvent']>(async () => 'queued')
  const onClose = vi.fn<() => void>()
  const onRecordingChange = vi.fn<(recording: boolean) => void>()
  const rendered = render(
    <Harness
      view={createProjectViewCache(store)(P)}
      local={session}
      commands={options.commands?.(store) ?? { voidEvent, recordEvent: recordEventSpy }}
      onClose={onClose}
      onRecordingChange={onRecordingChange}
    />,
  )
  await screen.findByRole('region', { name: 'Isca 1' })
  return { store, local: session, voidEvent, recordEvent: recordEventSpy, onClose, onRecordingChange, unmount: rendered.unmount }
}

const panel = () => screen.getByRole('region', { name: 'Isca 1' })
const title = () => within(panel()).getByRole('heading', { level: 2, name: 'Isca 1' })
const historyButton = () => within(panel()).getByRole('button', { name: ptBR.map.panelHistory })

/** "Ver histórico completo": the panel turns into the history. */
function openHistory() {
  fireEvent.click(historyButton())
  within(panel()).getByRole('heading', { name: ptBR.sites.historyHeading })
}

/** setup, then the history open. */
async function inHistory(prepare: (store: LocalStore) => Promise<void>, options: SetupOptions = {}) {
  const rendered = await setup(prepare, options)
  openHistory()
  return rendered
}

function historyRows(): HTMLElement[] {
  return [...panel().querySelectorAll<HTMLElement>('.history__row')]
}

/** A timeline row on one line: "type · detail". */
function rowText(row: HTMLElement): string {
  const titleText = row.querySelector('.history__title')?.textContent ?? ''
  const detail = row.querySelector('.history__detail')?.textContent ?? ''
  return `${titleText} · ${detail}`
}

/** The history rows' texts, top to bottom. */
function historyTexts(): string[] {
  return historyRows().map(rowText)
}

async function historyRow(text: string): Promise<HTMLElement> {
  return waitFor(() => {
    const row = historyRows().find((candidate) => rowText(candidate) === text)
    if (row === undefined) throw new Error(`no row for ${text}`)
    return row
  })
}

const TYPE_LABELS = new Set<string>(Object.values(ptBR.sites.eventTypes))

/** The labels of the type buttons in the panel, in order. */
function typeButtons(): string[] {
  return within(panel())
    .queryAllByRole('button')
    .map((button) => button.textContent ?? '')
    .filter((label) => TYPE_LABELS.has(label))
}

/** A past cycle's rows in the history (AA16 of slice F5-2d), top to bottom; not in historyRows(). */
function cycleRows(): HTMLElement[] {
  return [...panel().querySelectorAll<HTMLElement>('.history__cycle')]
}

/** A past cycle's line as "title · detail". */
function cycleText(row: HTMLElement): string {
  const titleText = row.querySelector('.history__cycle-title')?.textContent ?? ''
  const detail = row.querySelector('.history__cycle-detail')?.textContent ?? ''
  return `${titleText} · ${detail}`
}

function cycleTexts(): string[] {
  return cycleRows().map(cycleText)
}

/** The button of a past cycle's row: its own, not one of its records'. */
function cycleButton(row: HTMLElement): HTMLButtonElement {
  const button = row.querySelector<HTMLButtonElement>(':scope > .history__cycle-body > button')
  if (button === null) throw new Error('no cycle button')
  return button
}

function cycleRow(text: string): HTMLElement {
  const row = cycleRows().find((candidate) => cycleText(candidate) === text)
  if (row === undefined) throw new Error(`no cycle row for ${text}`)
  return row
}

/** Each cycle's aria-expanded, top to bottom. */
function cyclesExpanded(): (string | null)[] {
  return cycleRows().map((row) => cycleButton(row).getAttribute('aria-expanded'))
}

/** Taps every collapsed past cycle open, so its records are rows of the history. */
function expandCycles() {
  for (const row of cycleRows()) {
    if (cycleButton(row).getAttribute('aria-expanded') === 'false') fireEvent.click(cycleButton(row))
  }
}

const deleteButton = (row: HTMLElement) => within(row).queryByRole('button', { name: ptBR.sites.voidAction })
const identifyButton = (row: HTMLElement) => within(row).queryByRole('button', { name: ptBR.sites.identifyAction })

/** The texts of the rows that offer "Identificar espécie", top to bottom. */
function rowsWithIdentify(): string[] {
  return historyRows()
    .filter((row) => identifyButton(row) !== null)
    .map(rowText)
}

/** Compact's record rows (EE3 of slice F5-2c), top to bottom. */
function recentRows(): HTMLElement[] {
  return within(panel()).queryAllByRole('listitem')
}

/** A compact row as "type · detail", from its two parts. */
function recentText(row: HTMLElement): string {
  const titleText = row.querySelector('.recent__title')?.textContent ?? ''
  const detail = row.querySelector('.recent__detail')?.textContent ?? ''
  return `${titleText} · ${detail}`
}

describe('compact', () => {
  test('(g1) the last 3 records, newest first, as a small timeline; read only', async () => {
    // INSTALLED 03/11, CAPTURED 04/11, IDENTIFIED 05/11 (Jataí), INSPECTED 06/11: the
    // installation is the fourth from the end, so not shown.
    await setup((store) =>
      confirmedSite(store, [
        event('e-1', 'INSTALLED', local(11, 3)),
        event('e-2', 'CAPTURED', local(11, 4)),
        identified('e-3', 'e-2', JATAI.id, local(11, 5)),
        event('e-4', 'INSPECTED', local(11, 6)),
      ]),
    )

    const rows = recentRows()
    expect(within(panel()).getByRole('heading', { name: ptBR.map.panelRecent })).toBeTruthy()
    expect(rows.map(recentText)).toEqual([
      'Inspeção · 06/11, 10:00',
      'Identificação · 05/11, 10:00 · Jataí · captura de 04/11',
      'Captura · 04/11, 10:00 · Jataí',
    ])
    // A record that changes the status: that status's mark; one that changes none: the grey dot.
    const dots = rows.map((row) => {
      const mark = row.querySelector('.recent__dot .status-mark')
      return mark === null ? (row.querySelector('.recent__dot .recent__dot-neutral') === null ? null : 'neutral') : mark.className
    })
    expect(dots).toEqual(['neutral', 'neutral', 'status-mark status-mark--captured'])
    // The line down to the next row's dot, under every dot but the last.
    expect(rows.map((row) => row.querySelector('.recent__line') !== null)).toEqual([true, true, false])
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.voidAction })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
  })

  test('(g1) a status-changing record has its status mark: every status of CAPTURED_HISTORY', async () => {
    await setup((store) => confirmedSite(store, CAPTURED_HISTORY))

    expect(recentRows().map((row) => row.querySelector('.recent__dot .status-mark')?.className)).toEqual([
      'status-mark status-mark--captured',
      'status-mark status-mark--active',
      'status-mark status-mark--armed',
    ])
  })

  describe('(g2) EE5: one record while a rejection box is shown', () => {
    // Four confirmed records: three would show without a rejection.
    const FOUR = [
      event('e-1', 'INSTALLED', local(11, 3)),
      event('e-2', 'INSPECTED', local(11, 5)),
      event('e-3', 'ACTIVITY', local(11, 9)),
      event('e-4', 'CAPTURED', local(11, 10), JATAI.id),
    ]

    test('a site rejection: the last record only, under "Último registro"', async () => {
      await setup(async (store) => {
        await confirmedSite(store, FOUR)
        await rejected(store, recordEvent('e-5', 'INSPECTED', local(11, 12, 15, 30)))
      })

      expect(within(panel()).getByText('Não foi possível salvar: Inspeção de 12/11, 15:30.')).toBeTruthy()
      expect(within(panel()).getByRole('heading', { name: ptBR.map.panelLast })).toBeTruthy()
      expect(within(panel()).queryByRole('heading', { name: ptBR.map.panelRecent })).toBeNull()
      expect(recentRows()).toHaveLength(1)
      expect(recentRows()[0]?.querySelector('.recent__line')).toBeNull()
    })

    test('a project rejection: the same', async () => {
      // The site and its capture are queued behind the project: two records.
      await setup(rejectedProject)

      expect(within(panel()).getByText(ptBR.sites.projectRejected)).toBeTruthy()
      expect(within(panel()).getByRole('heading', { name: ptBR.map.panelLast })).toBeTruthy()
      expect(recentRows().map(recentText)).toEqual(['Captura · 04/11, 10:00'])
      expect(recentRows()[0]?.querySelector('.recent__line')).toBeNull()
    })

    test('an invalid history with no rejection has no box: 3 records, "Últimos registros"', async () => {
      await setup((store) =>
        confirmedSite(store, [
          event('e-1', 'INSTALLED', local(11, 3)),
          event('e-2', 'LOST', local(11, 4)),
          event('e-3', 'INSPECTED', local(11, 5)),
          event('e-4', 'INSPECTED', local(11, 6)),
        ]),
      )

      expect(within(panel()).getByText('Histórico inválido · desde 04/11')).toBeTruthy()
      expect(within(panel()).getByRole('heading', { name: ptBR.map.panelRecent })).toBeTruthy()
      expect(within(panel()).queryByRole('heading', { name: ptBR.map.panelLast })).toBeNull()
      expect(recentRows()).toHaveLength(3)
    })
  })

  test('a CAPTURED site: the recordable types, never "Identificação"; a tap opens the form for its type', async () => {
    const { onRecordingChange } = await setup((store) => confirmedSite(store, CAPTURED_HISTORY))

    expect(typeButtons()).toEqual(['Perda', 'Coleta', 'Inspeção'])
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.eventTypes.IDENTIFIED })).toBeNull()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Perda' }))
    expect(screen.getByRole('region', { name: ptBR.sites.recordTitles.LOST })).toBeTruthy()
    expect(onRecordingChange).toHaveBeenCalledExactlyOnceWith(true)
  })

  test('a site rejection: its text, the new hint, Tentar de novo and Descartar (with its confirmation); no type button', async () => {
    let seq = 0
    const { local: session } = await setup(async (store) => {
      await confirmedSite(store, CAPTURED_HISTORY)
      seq = await rejected(store, recordEvent('e-4', 'INSPECTED', local(11, 12, 15, 30)))
    })

    const box = within(panel()).getByText('Não foi possível salvar: Inspeção de 12/11, 15:30.').parentElement
    if (box === null) throw new Error('no alert box')
    expect(within(box).getByText(ptBR.map.panelRejectionHint)).toBeTruthy()
    expect(ptBR.map.panelRejectionHint).not.toContain('histórico')
    expect(typeButtons()).toEqual([])

    fireEvent.click(within(box).getByRole('button', { name: ptBR.retry }))
    expect(session.retry).toHaveBeenCalledExactlyOnceWith(seq)

    fireEvent.click(within(box).getByRole('button', { name: ptBR.projects.discard }))
    expect(session.discard).not.toHaveBeenCalled()
    fireEvent.click(within(box).getByRole('button', { name: ptBR.projects.confirmDiscard }))
    expect(session.discard).toHaveBeenCalledExactlyOnceWith(seq)
  })

  // jsdom applies no stylesheet: styles.css styles these buttons by position (nth-of-type) and
  // hides the first while there is a third, so a change in their order or number fails here.
  test('a site rejection: the button order styles.css relies on', async () => {
    await setup(async (store) => {
      await confirmedSite(store, CAPTURED_HISTORY)
      await rejected(store, recordEvent('e-4', 'INSPECTED', local(11, 12, 15, 30)))
    })

    const box = within(panel()).getByText('Não foi possível salvar: Inspeção de 12/11, 15:30.').parentElement
    if (box === null) throw new Error('no alert box')
    const buttons = () => within(box).getAllByRole('button').map((button) => button.textContent)

    expect(buttons()).toEqual([ptBR.retry, ptBR.projects.discard])
    fireEvent.click(within(box).getByRole('button', { name: ptBR.projects.discard }))
    expect(buttons()).toEqual([ptBR.retry, ptBR.projects.confirmDiscard, ptBR.projects.cancel])
  })

  test('a project rejection: the project sentence, no type buttons', async () => {
    await setup(rejectedProject)

    expect(within(panel()).getByText(ptBR.sites.projectRejected)).toBeTruthy()
    expect(within(panel()).queryByRole('button', { name: ptBR.retry })).toBeNull()
    expect(typeButtons()).toEqual([])
  })

  test('an invalid history: no type buttons and no sentence', async () => {
    await setup((store) => confirmedSite(store, [event('e-1', 'INSTALLED', local(11, 3)), event('e-2', 'LOST', local(11, 4))]))

    expect(within(panel()).getByText('Histórico inválido · desde 04/11')).toBeTruthy()
    expect(within(panel()).queryByRole('heading', { name: ptBR.sites.recordHeading })).toBeNull()
    expect(typeButtons()).toEqual([])
  })

  test('the X and Escape call onClose', async () => {
    const { onClose } = await setup((store) => confirmedSite(store, CAPTURED_HISTORY))

    fireEvent.click(within(panel()).getByRole('button', { name: ptBR.map.panelClose }))
    fireEvent.keyDown(historyButton(), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(2)
  })

  test('"Ver histórico completo" opens the history and focuses the title', async () => {
    await setup((store) => confirmedSite(store, CAPTURED_HISTORY))

    openHistory()

    expect(panel().classList.contains('site-panel--history')).toBe(true)
    expect(document.activeElement).toBe(title())
    expect(within(panel()).queryByRole('button', { name: ptBR.map.panelHistory })).toBeNull()
  })
})

describe('the history: its box', () => {
  // jsdom applies no stylesheet (and Vitest empties CSS imports): that .history is the only
  // element of the panel that scrolls is styles.css's, checked on the device. Here, that the
  // fixed parts are outside it.
  test('the title, the status line and the rejection stay outside the list (ul.history, the scroller)', async () => {
    await inHistory(async (store) => {
      await confirmedSite(store, CAPTURED_HISTORY)
      await rejected(store, recordEvent('e-4', 'INSPECTED', local(11, 12, 15, 30)))
    })
    const list = within(panel()).getByRole('list')

    expect(list.classList.contains('history')).toBe(true)
    for (const fixed of [
      title(),
      within(panel()).getByText('Capturada · desde 10/11'),
      within(panel()).getByText('Não foi possível salvar: Inspeção de 12/11, 15:30.'),
      within(panel()).getByRole('heading', { name: ptBR.sites.historyHeading }),
    ]) {
      expect(list.contains(fixed)).toBe(false)
    }
    expect(panel().querySelectorAll('ul')).toHaveLength(1)
  })

  test('the X is "Fechar histórico" and goes back to compact, focus on "Ver histórico completo"; onClose not called', async () => {
    const { onClose } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))

    fireEvent.click(within(panel()).getByRole('button', { name: ptBR.map.closeHistory }))

    expect(onClose).not.toHaveBeenCalled()
    expect(panel().classList.contains('site-panel--history')).toBe(false)
    expect(document.activeElement).toBe(historyButton())
    expect(within(panel()).getByRole('button', { name: ptBR.map.panelClose })).toBeTruthy()
  })

  test('Escape in the history goes back to compact; onClose not called', async () => {
    const { onClose } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))

    fireEvent.keyDown(title(), { key: 'Escape' })

    expect(onClose).not.toHaveBeenCalled()
    expect(within(panel()).getByRole('button', { name: ptBR.map.panelHistory })).toBeTruthy()
  })
})

describe('the history: its rows', () => {
  test('newest first, with the species and the status line', async () => {
    await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))

    expect(within(panel()).getByText('Capturada · desde 10/11')).toBeTruthy()
    expect(historyTexts()).toEqual(['Captura · 10/11, 10:00 · Jataí', 'Atividade · 09/11, 10:00', 'Instalação · 03/11, 10:00'])
  })

  test('a species that is not in the catalogue: no name', async () => {
    await inHistory((store) =>
      confirmedSite(store, [event('e-1', 'INSTALLED', local(11, 3)), event('e-2', 'CAPTURED', local(11, 4), 'sp-unknown')], []),
    )

    expect(historyTexts()[0]).toBe('Captura · 04/11, 10:00')
  })

  test('every event voided: "Nenhum registro", no list', async () => {
    await inHistory(async (store) => {
      await confirmedSite(store, [event('e-1', 'INSTALLED', local(11, 3))])
      await store.enqueue({ kind: 'voidEvent', projectId: P, baitSiteId: 's-1', eventId: 'e-1' })
    })

    expect(within(panel()).getByText(ptBR.sites.emptyHistory)).toBeTruthy()
    expect(within(panel()).queryByRole('list')).toBeNull()
  })

  test('the dots: the status each record leaves the site in, neutral when none; the last row has no line', async () => {
    await inHistory((store) =>
      confirmedSite(store, [
        event('e-01', 'INSTALLED', local(11, 1)),
        event('e-02', 'ACTIVITY', local(11, 2)),
        event('e-03', 'INSPECTED', local(11, 3)),
        event('e-04', 'CAPTURED', local(11, 4)),
        identified('e-05', 'e-04', JATAI.id, local(11, 5)),
        event('e-06', 'LOST', local(11, 6)),
        event('e-07', 'CAPTURED', local(11, 7)),
        event('e-08', 'COLLECTED', local(11, 8)),
        event('e-09', 'INSTALLED', local(11, 9)),
        event('e-10', 'REMOVED', local(11, 10)),
      ]),
    )
    // Two closed cycles: the newer starts open (GG2 of slice F5-2d); the older opens on a tap.
    expandCycles()
    const dot = (row: HTMLElement) => {
      const column = row.querySelector('.history__dot')
      if (column?.querySelector('.history__dot-neutral') !== null) return 'neutral'
      return column.querySelector('.status-mark')?.className.replace('status-mark status-mark--', '') ?? 'none'
    }

    const rows = historyRows()
    expect(rows.map((row) => [row.querySelector('.history__title')?.textContent, dot(row)])).toEqual([
      ['Retirada', 'empty'],
      ['Instalação', 'armed'],
      ['Coleta', 'empty'],
      ['Captura', 'captured'],
      ['Perda', 'lost'],
      ['Identificação', 'neutral'],
      ['Captura', 'captured'],
      ['Inspeção', 'neutral'],
      ['Atividade', 'active'],
      ['Instalação', 'armed'],
    ])
    // Each cycle's INSTALLED is the last record of its own list (AA16): no line under it.
    expect(rows.map((row) => row.querySelector('.history__line') !== null)).toEqual([true, false, ...Array<boolean>(7).fill(true), false])
    for (const row of rows) expect(row.querySelector('.history__dot')?.getAttribute('aria-hidden')).toBe('true')
  })

  test('a site rejection: no delete, no identify, still the rows', async () => {
    await inHistory(async (store) => {
      await confirmedSite(store, CAPTURED_HISTORY)
      await rejected(store, recordEvent('e-4', 'INSPECTED', local(11, 12, 15, 30)))
    })

    // The rejected inspection is still in the view, at the top.
    expect(historyTexts()).toEqual([
      'Inspeção · 12/11, 15:30',
      'Captura · 10/11, 10:00 · Jataí',
      'Atividade · 09/11, 10:00',
      'Instalação · 03/11, 10:00',
    ])
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.voidAction })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
  })

  test('a project rejection: its sentence, no delete, no identify', async () => {
    await inHistory(rejectedProject)

    expect(within(panel()).getByText(ptBR.sites.projectRejected)).toBeTruthy()
    expect(historyTexts()[0]).toBe('Captura · 04/11, 10:00')
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.voidAction })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
  })

  test('an invalid history: the delete button on every row (it is how it gets fixed), no identify', async () => {
    await inHistory((store) =>
      confirmedSite(store, [event('e-1', 'INSTALLED', local(11, 3)), event('e-2', 'LOST', local(11, 4)), event('e-3', 'CAPTURED', local(11, 5))]),
    )

    expect(within(panel()).getAllByRole('button', { name: ptBR.sites.voidAction })).toHaveLength(3)
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
  })
})

describe('the history grouped by cycle (AA16 of slice F5-2d)', () => {
  // Three cycles: lost 12/09 (a capture of 20/08 with no species); collected 02/11 (a capture of
  // 15/10, Jataí); the open one, installed 05/11, with an activity 08/11.
  const LOST_CYCLE = [
    event('e-a1', 'INSTALLED', local(8, 1)),
    event('e-a2', 'CAPTURED', local(8, 20)),
    event('e-a3', 'LOST', local(9, 12)),
  ]
  const COLLECTED_CYCLE = [
    event('e-b1', 'INSTALLED', local(9, 15)),
    event('e-b2', 'CAPTURED', local(10, 15), JATAI.id),
    event('e-b3', 'COLLECTED', local(11, 2)),
  ]
  const OPEN_CYCLE = [event('e-c1', 'INSTALLED', local(11, 5)), event('e-c2', 'ACTIVITY', local(11, 8))]
  const THREE_CYCLES = [...LOST_CYCLE, ...COLLECTED_CYCLE, ...OPEN_CYCLE]
  const COLLECTED_LINE = 'Coletada em 02/11 · Captura de 15/10 · Jataí'
  const LOST_LINE = 'Perdida em 12/09 · Captura de 20/08 · sem espécie'

  /** The history list's own items, top to bottom: a record row, the subtitle or a past cycle. */
  function listItems(): string[] {
    const list = panel().querySelector('ul.history')
    return [...(list?.children ?? [])].map((item) =>
      item.classList.contains('history__row') ? 'row' : item.classList.contains('history__cycle') ? 'cycle' : item.textContent ?? '',
    )
  }

  const subtitle = () => within(panel()).queryByRole('heading', { level: 4, name: ptBR.sites.previousCycles })

  test('(h1) the open cycle\'s records, then "Ciclos anteriores", then each past cycle as one collapsed line, newest first', async () => {
    await inHistory((store) => confirmedSite(store, THREE_CYCLES))

    expect(historyTexts()).toEqual(['Atividade · 08/11, 10:00', 'Instalação · 05/11, 10:00'])
    expect(listItems()).toEqual(['row', 'row', ptBR.sites.previousCycles, 'cycle', 'cycle'])
    expect(subtitle()?.closest('li')?.parentElement?.classList.contains('history')).toBe(true)
    expect(cycleTexts()).toEqual([COLLECTED_LINE, LOST_LINE])
    expect(cyclesExpanded()).toEqual(['false', 'false'])
    // Its name is its text, the two parts apart.
    expect(within(panel()).getByRole('button', { name: 'Coletada em 02/11 Captura de 15/10 · Jataí' })).toBe(cycleButton(cycleRow(COLLECTED_LINE)))
    // The open cycle's INSTALLED is the last of its records: no line under it.
    expect(historyRows().map((row) => row.querySelector('.history__line') !== null)).toEqual([true, false])
  })

  test('(h2) a tap opens a line on its records, with the trash and the chip; another tap closes it; two can be open (GG3)', async () => {
    await inHistory((store) => confirmedSite(store, THREE_CYCLES))
    const collected = cycleButton(cycleRow(COLLECTED_LINE))

    collected.focus()
    fireEvent.click(collected)

    expect(collected.getAttribute('aria-expanded')).toBe('true')
    // The focus stays on the line.
    expect(document.activeElement).toBe(collected)
    const records = cycleRow(COLLECTED_LINE).querySelectorAll<HTMLElement>('.history__row')
    expect([...records].map(rowText)).toEqual(['Coleta · 02/11, 10:00', 'Captura · 15/10, 10:00 · Jataí', 'Instalação · 15/09, 10:00'])
    expect([...records].map((row) => deleteButton(row) !== null)).toEqual([true, true, true])
    expect(rowsWithIdentify()).toEqual(['Captura · 15/10, 10:00 · Jataí'])
    expect([...records].map((row) => row.querySelector('.history__line') !== null)).toEqual([true, true, false])

    fireEvent.click(cycleButton(cycleRow(LOST_LINE)))

    expect(cyclesExpanded()).toEqual(['true', 'true'])
    expect(rowsWithIdentify()).toEqual(['Captura · 15/10, 10:00 · Jataí', 'Captura · 20/08, 10:00'])

    fireEvent.click(collected)

    expect(cyclesExpanded()).toEqual(['false', 'true'])
    expect(cycleRow(COLLECTED_LINE).querySelector('.history__row')).toBeNull()
    expect(historyTexts()).toEqual([
      'Atividade · 08/11, 10:00',
      'Instalação · 05/11, 10:00',
      'Perda · 12/09, 10:00',
      'Captura · 20/08, 10:00',
      'Instalação · 01/08, 10:00',
    ])
  })

  test('(h3) no open cycle: no subtitle; the most recent cycle open, the others closed (GG2); its capture offers "Identificar espécie"', async () => {
    await inHistory((store) => confirmedSite(store, [...LOST_CYCLE, ...COLLECTED_CYCLE]))

    expect(subtitle()).toBeNull()
    expect(listItems()).toEqual(['cycle', 'cycle'])
    expect(cycleTexts()).toEqual([COLLECTED_LINE, LOST_LINE])
    expect(cyclesExpanded()).toEqual(['true', 'false'])
    expect(historyTexts()).toEqual(['Coleta · 02/11, 10:00', 'Captura · 15/10, 10:00 · Jataí', 'Instalação · 15/09, 10:00'])
    expect(rowsWithIdentify()).toEqual(['Captura · 15/10, 10:00 · Jataí'])
  })

  test('(h4) a line opened, back to compact and into the history again: the rule again (closed with an open cycle)', async () => {
    await inHistory((store) => confirmedSite(store, THREE_CYCLES))
    fireEvent.click(cycleButton(cycleRow(COLLECTED_LINE)))
    expect(cyclesExpanded()).toEqual(['true', 'false'])

    fireEvent.click(within(panel()).getByRole('button', { name: ptBR.map.closeHistory }))
    openHistory()

    expect(cyclesExpanded()).toEqual(['false', 'false'])
  })

  test('(h5) an invalid history: the plain list of every record, no cycle rows', async () => {
    await inHistory((store) =>
      confirmedSite(store, [
        event('e-1', 'INSTALLED', local(11, 3)),
        event('e-2', 'REMOVED', local(11, 4)),
        event('e-3', 'INSTALLED', local(11, 5)),
        event('e-4', 'LOST', local(11, 6)),
      ]),
    )

    expect(within(panel()).getByText(`${ptBR.sites.invalidHistory} · desde 06/11`)).toBeTruthy()
    expect(cycleRows()).toEqual([])
    expect(subtitle()).toBeNull()
    expect(historyTexts()).toEqual(['Perda · 06/11, 10:00', 'Instalação · 05/11, 10:00', 'Retirada · 04/11, 10:00', 'Instalação · 03/11, 10:00'])
  })

  test('(h6) a late identification shows in its capture\'s cycle, not among the open cycle\'s records', async () => {
    await inHistory((store) =>
      confirmedSite(
        store,
        [
          event('e-1', 'INSTALLED', local(11, 3)),
          event('e-2', 'CAPTURED', local(11, 4)),
          event('e-3', 'COLLECTED', local(11, 5)),
          event('e-4', 'INSTALLED', local(11, 6)),
          event('e-5', 'ACTIVITY', local(11, 7)),
          identified('e-6', 'e-2', MANDACAIA.id, local(11, 8)),
        ],
        SPECIES,
      ),
    )

    expect(historyTexts()).toEqual(['Atividade · 07/11, 10:00', 'Instalação · 06/11, 10:00'])
    expect(cycleTexts()).toEqual(['Coletada em 05/11 · Captura de 04/11 · Mandaçaia'])

    fireEvent.click(cycleButton(cycleRow('Coletada em 05/11 · Captura de 04/11 · Mandaçaia')))

    const records = cycleRow('Coletada em 05/11 · Captura de 04/11 · Mandaçaia').querySelectorAll<HTMLElement>('.history__row')
    expect([...records].map(rowText)).toEqual([
      'Identificação · 08/11, 10:00 · Mandaçaia · captura de 04/11',
      'Coleta · 05/11, 10:00',
      'Captura · 04/11, 10:00 · Mandaçaia',
      'Instalação · 03/11, 10:00',
    ])
  })

  test.each<[string, LocalEvent[], string]>([
    [
      'COLLECTED, with the species',
      [event('e-1', 'INSTALLED', local(11, 1)), event('e-2', 'CAPTURED', local(11, 2), JATAI.id), event('e-3', 'COLLECTED', local(11, 3))],
      'Coletada em 03/11 · Captura de 02/11 · Jataí',
    ],
    [
      'REMOVED, no capture',
      [event('e-1', 'INSTALLED', local(11, 1)), event('e-2', 'ACTIVITY', local(11, 2)), event('e-3', 'REMOVED', local(11, 3))],
      'Retirada em 03/11 · Sem captura',
    ],
    [
      'LOST, then INSTALLED: the date of the loss',
      [event('e-1', 'INSTALLED', local(11, 1)), event('e-2', 'CAPTURED', local(11, 2)), event('e-3', 'LOST', local(11, 3))],
      'Perdida em 03/11 · Captura de 02/11 · sem espécie',
    ],
    [
      'two captures: the last',
      [
        event('e-1', 'INSTALLED', local(11, 1)),
        event('e-2', 'CAPTURED', local(11, 2), JATAI.id),
        event('e-3', 'LOST', local(11, 3)),
        event('e-4', 'CAPTURED', local(11, 4), MANDACAIA.id),
        event('e-5', 'COLLECTED', local(11, 5)),
      ],
      'Coletada em 05/11 · Captura de 04/11 · Mandaçaia',
    ],
    [
      'the species that counts, through an identification',
      [
        event('e-1', 'INSTALLED', local(11, 1)),
        event('e-2', 'CAPTURED', local(11, 2), JATAI.id),
        identified('e-3', 'e-2', BORA.id, local(11, 3)),
        event('e-4', 'COLLECTED', local(11, 4)),
      ],
      'Coletada em 04/11 · Captura de 02/11 · Borá',
    ],
    [
      'no species: "sem espécie"',
      [event('e-1', 'INSTALLED', local(11, 1)), event('e-2', 'CAPTURED', local(11, 2)), event('e-3', 'COLLECTED', local(11, 3))],
      'Coletada em 03/11 · Captura de 02/11 · sem espécie',
    ],
    [
      'a species not in the catalogue: no suffix',
      [event('e-1', 'INSTALLED', local(11, 1)), event('e-2', 'CAPTURED', local(11, 2), 'sp-unknown'), event('e-3', 'COLLECTED', local(11, 3))],
      'Coletada em 03/11 · Captura de 02/11',
    ],
  ])('(h7) the line: %s', async (_name, events, line) => {
    // Installed again on 20/11, so each of these is a past cycle.
    await inHistory((store) => confirmedSite(store, [...events, event('e-9', 'INSTALLED', local(11, 20))], SPECIES))

    expect(cycleTexts()).toEqual([line])
  })

  test('(h8) a site rejection: the lines still there and still open; inside, no trash and no chip', async () => {
    await inHistory(async (store) => {
      await confirmedSite(store, THREE_CYCLES)
      await rejected(store, recordEvent('e-c3', 'INSPECTED', local(11, 12, 15, 30)))
    })

    expect(cycleTexts()).toEqual([COLLECTED_LINE, LOST_LINE])
    fireEvent.click(cycleButton(cycleRow(COLLECTED_LINE)))

    expect(cyclesExpanded()).toEqual(['true', 'false'])
    expect(historyTexts()).toContain('Captura · 15/10, 10:00 · Jataí')
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.voidAction })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
  })

  test('(h9) only an open cycle: no subtitle, no cycle rows, the list as before', async () => {
    await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))

    expect(subtitle()).toBeNull()
    expect(cycleRows()).toEqual([])
    expect(listItems()).toEqual(['row', 'row', 'row'])
    expect(historyTexts()).toEqual(['Captura · 10/11, 10:00 · Jataí', 'Atividade · 09/11, 10:00', 'Instalação · 03/11, 10:00'])
    expect(panel().querySelectorAll('ul')).toHaveLength(1)
  })
})

describe('Apagar registro (AA10)', () => {
  const top = () => historyRow('Captura · 10/11, 10:00 · Jataí')

  test('the icon button is named "Apagar registro"; the confirmation shows "Apagar registro" and "Cancelar", the icon gone', async () => {
    await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
    const row = await top()

    const icon = deleteButton(row)
    expect(icon?.textContent).toBe('')
    expect(icon?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    if (icon === null) throw new Error('no delete button')
    fireEvent.click(icon)

    expect(row.querySelector('.history__delete')).toBeNull()
    const confirmation = row.querySelector<HTMLElement>('.history__confirm')
    if (confirmation === null) throw new Error('no confirmation')
    expect(within(confirmation).getAllByRole('button').map((button) => button.textContent)).toEqual([
      ptBR.sites.confirmVoid,
      ptBR.projects.cancel,
    ])
    expect(ptBR.sites.confirmVoid).toBe('Apagar registro')
  })

  test('needs the confirmation, then calls voidEvent with the site of the view and the event id', async () => {
    const { voidEvent } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
    const row = await top()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    expect(voidEvent).not.toHaveBeenCalled()
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.confirmVoid }))

    expect(voidEvent).toHaveBeenCalledOnce()
    const [projectId, voidedSite, eventId] = voidEvent.mock.calls[0] ?? []
    expect([projectId, voidedSite?.id, eventId]).toEqual([P, 's-1', 'e-3'])
  })

  test('Cancelar goes back to the icon without deleting', async () => {
    const { voidEvent } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
    const row = await top()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    fireEvent.click(within(row).getByRole('button', { name: ptBR.projects.cancel }))

    expect(deleteButton(row)).toBeTruthy()
    expect(within(row).queryByRole('button', { name: ptBR.projects.cancel })).toBeNull()
    expect(voidEvent).not.toHaveBeenCalled()
  })

  test.each<[string, () => Promise<CommandOutcome>, string]>([
    ["'invalidSequence'", async () => 'invalidSequence', ptBR.sites.voidBlocked],
    ["'notReady'", async () => 'notReady', ptBR.projects.changeFailed],
    [
      'a rejected promise',
      async () => {
        throw new Error('enqueue failed')
      },
      ptBR.projects.changeFailed,
    ],
  ])('%s: its text on that row only, and the icon again', async (_name, outcome, text) => {
    const { voidEvent } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
    voidEvent.mockImplementation(outcome)
    const row = await top()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.confirmVoid }))

    expect((await within(row).findByRole('alert')).textContent).toBe(text)
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(deleteButton(row)).toBeTruthy()
  })

  test('the confirmation is disabled while the delete is running', async () => {
    const { voidEvent } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
    let finish: (outcome: CommandOutcome) => void = () => {}
    voidEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const row = await top()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    const confirm = within(row).getByRole<HTMLButtonElement>('button', { name: ptBR.sites.confirmVoid })
    fireEvent.click(confirm)
    expect(confirm.disabled).toBe(true)
    expect(within(row).getByRole<HTMLButtonElement>('button', { name: ptBR.projects.cancel }).disabled).toBe(true)
    fireEvent.click(confirm)
    expect(voidEvent).toHaveBeenCalledOnce()

    await act(async () => finish('invalidSequence'))
    expect(deleteButton(row)).toBeTruthy()
  })

  test('with the real commands over the fake store: a confirmed delete removes the row and the status follows', async () => {
    await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY), { commands: realCommands })
    const row = await top()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.confirmVoid }))

    await waitFor(() => expect(historyTexts()).toEqual(['Atividade · 09/11, 10:00', 'Instalação · 03/11, 10:00']))
    // Still the history, now of a site with another status: no "aguardando envio" (AA11).
    expect(within(panel()).getByText('Com atividade · desde 09/11')).toBeTruthy()
    expect(panel().classList.contains('site-panel--history')).toBe(true)
  })
})

describe('Identificar espécie: where it is offered', () => {
  test('every capture row of two cycles, and no other row', async () => {
    await inHistory((store) => confirmedSite(store, TWO_CYCLES))
    expandCycles()

    expect(rowsWithIdentify()).toEqual(['Captura · 07/11, 10:00 · Jataí', 'Captura · 04/11, 10:00'])
  })

  test.each<[string, LocalEvent[], string]>([
    ['EMPTY after the capture was collected', TWO_CYCLES.slice(0, 3), 'Vazia · desde 05/11'],
    ['ARMED again in a new cycle', TWO_CYCLES.slice(0, 4), 'Armada · desde 06/11'],
  ])('a capture of an earlier cycle, the site %s', async (_name, events, status) => {
    await inHistory((store) => confirmedSite(store, events))
    // EMPTY: the cycle is already open (GG2 of slice F5-2d); ARMED: it opens on a tap.
    expandCycles()

    expect(within(panel()).getByText(status)).toBeTruthy()
    expect(rowsWithIdentify()).toEqual(['Captura · 04/11, 10:00'])
  })

  test('a pending capture', async () => {
    await inHistory(async (store) => {
      await confirmedSite(store, [event('e-1', 'INSTALLED', local(11, 3))])
      await store.enqueue(recordEvent('e-2', 'CAPTURED', local(11, 4)))
    })

    expect(rowsWithIdentify()).toEqual(['Captura · 04/11, 10:00'])
  })

  test('an identified capture: not offered (N1-b), on neither row; the delete button still on both', async () => {
    await inHistory((store) =>
      confirmedSite(store, [...CAPTURED_HISTORY, identified('e-4', 'e-3', MANDACAIA.id, local(11, 11))], SPECIES),
    )
    const identification = await historyRow('Identificação · 11/11, 10:00 · Mandaçaia · captura de 10/11')
    const capture = await historyRow('Captura · 10/11, 10:00 · Mandaçaia')

    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()
    expect(deleteButton(identification)).toBeTruthy()
    expect(deleteButton(capture)).toBeTruthy()
  })

  test('a capture with its own species and no identification: offered (identifying corrects it)', async () => {
    await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))

    expect(rowsWithIdentify()).toEqual(['Captura · 10/11, 10:00 · Jataí'])
  })
})

describe('Identificar espécie: the chip and the picker', () => {
  const older = () => historyRow('Captura · 04/11, 10:00')

  async function opened(prepare: (store: LocalStore) => Promise<void> = (store) => confirmedSite(store, TWO_CYCLES, SPECIES)) {
    const t = await inHistory(prepare)
    // The older capture is in a past cycle: its line opens on a tap (AA16 of slice F5-2d).
    expandCycles()
    const row = await older()
    const chip = identifyButton(row)
    if (chip === null) throw new Error('no chip')
    fireEvent.click(chip)
    return {
      ...t,
      row,
      select: () => within(row).getByLabelText<HTMLSelectElement>(ptBR.sites.speciesLabel),
      save: () => within(row).getByRole<HTMLButtonElement>('button', { name: ptBR.sites.save }),
      cancel: () => within(row).getByRole<HTMLButtonElement>('button', { name: ptBR.projects.cancel }),
    }
  }

  test('opens without the chip, its select focused, "Escolha a espécie" and Salvar disabled; the species by common name', async () => {
    const t = await opened()

    expect(identifyButton(t.row)).toBeNull()
    expect(document.activeElement).toBe(t.select())
    expect(t.select().value).toBe('')
    expect(t.save().disabled).toBe(true)
    expect([...t.select().options].map((option) => [option.value, option.textContent])).toEqual([
      ['', ptBR.sites.chooseSpecies],
      ['sp-bora', 'Borá (Tetragona clavipes)'],
      ['sp-jatai', 'Jataí (Tetragonisca angustula)'],
      ['sp-mandacaia', 'Mandaçaia (Melipona quadrifasciata)'],
    ])
    expect(screen.queryByText(ptBR.sites.speciesUnknown)).toBeNull()
  })

  test('CC3 (c1): opening the picker puts it in the chip\'s place on that row; the other capture row keeps its chip', async () => {
    const t = await opened()
    const other = await historyRow('Captura · 07/11, 10:00 · Jataí')

    expect(identifyButton(t.row)).toBeNull()
    expect(t.row.querySelector('.identify')).not.toBeNull()
    expect(document.activeElement).toBe(t.select())
    expect(identifyButton(other)).toBeTruthy()
    expect(within(other).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull()
  })

  test('CC3 (c2): Cancelar brings the chip back, with the focus on it, and records nothing', async () => {
    const t = await opened()
    fireEvent.change(t.select(), { target: { value: 'sp-jatai' } })

    fireEvent.click(t.cancel())

    const chip = identifyButton(t.row)
    expect(chip).toBeTruthy()
    expect(document.activeElement).toBe(chip)
    expect(within(t.row).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull()
    expect(t.recordEvent).not.toHaveBeenCalled()
  })

  test('CC3 (c3): a failure (a refused sequence) keeps the picker open with its alert, still without the chip', async () => {
    const t = await opened()
    t.recordEvent.mockResolvedValue(PLAIN_REFUSAL)

    fireEvent.change(t.select(), { target: { value: 'sp-jatai' } })
    fireEvent.click(t.save())

    expect((await within(t.row).findByRole('alert')).textContent).toBe(ptBR.sites.identifyFailed)
    expect(t.select().value).toBe('sp-jatai')
    expect(identifyButton(t.row)).toBeNull()
  })

  test('no species synced: only "Escolha a espécie", Salvar stays disabled', async () => {
    const t = await opened((store) => confirmedSite(store, TWO_CYCLES, []))

    expect([...t.select().options].map((option) => option.textContent)).toEqual([ptBR.sites.chooseSpecies])
    expect(t.save().disabled).toBe(true)
  })

  test('choose + Salvar: an IDENTIFIED of the tapped capture (not the latest), dated now; queued closes it', async () => {
    const t = await opened()

    fireEvent.change(t.select(), { target: { value: 'sp-bora' } })
    expect(t.save().disabled).toBe(false)
    fireEvent.click(t.save())

    expect(t.recordEvent).toHaveBeenCalledOnce()
    const [projectId, identifiedSite, newEvent] = t.recordEvent.mock.calls[0] ?? []
    expect([projectId, identifiedSite?.id]).toEqual([P, 's-1'])
    expect(newEvent).toEqual({ type: 'IDENTIFIED', speciesId: 'sp-bora', identifiedEventId: 'e-2', occurredAt: null })
    await waitFor(() => expect(within(t.row).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull())
    // The spy writes nothing, so the view still has no identification and the chip is back;
    // the focus does not go to it on a queued save (with the real commands the row has no chip).
    const chip = identifyButton(t.row)
    expect(chip).toBeTruthy()
    expect(document.activeElement).not.toBe(chip)
    expect(t.voidEvent).not.toHaveBeenCalled()
  })

  test.each<[string, () => Promise<RecordOutcome | DateOutcome>, string]>([
    ['a refused sequence without a reason', async () => PLAIN_REFUSAL, ptBR.sites.identifyFailed],
    // (r4) DD3: the reasons speak of a date; an identification keeps its own text.
    ['(r4) a refused sequence with a reason', async () => REFUSAL_BREAKS_LATER, ptBR.sites.identifyFailed],
    // (t5) of the fixes of slice F5-2c: dated now, only a wrong device clock gives these.
    ["(t5) 'dateInFuture'", async () => 'dateInFuture', ptBR.sites.identifyFailed],
    ["(t5) 'dateTooEarly'", async () => 'dateTooEarly', ptBR.sites.identifyFailed],
    ["'notReady'", async () => 'notReady', ptBR.sites.saveFailed],
    [
      'a rejected promise',
      async () => {
        throw new Error('enqueue failed')
      },
      ptBR.sites.saveFailed,
    ],
  ])('%s: its text on that row only; still open, chosen, Salvar enabled', async (_name, outcome, text) => {
    const t = await opened()
    t.recordEvent.mockImplementation(outcome)

    fireEvent.change(t.select(), { target: { value: 'sp-jatai' } })
    fireEvent.click(t.save())

    expect((await within(t.row).findByRole('alert')).textContent).toBe(text)
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(t.select().value).toBe('sp-jatai')
    expect(t.save().disabled).toBe(false)
  })

  test('Salvar and Cancelar disabled while saving, no chip: a double tap records one identification', async () => {
    const t = await opened()
    let finish: (outcome: RecordOutcome) => void = () => {}
    t.recordEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)))

    fireEvent.change(t.select(), { target: { value: 'sp-jatai' } })
    fireEvent.click(t.save())
    expect(t.save().disabled).toBe(true)
    expect(t.cancel().disabled).toBe(true)
    expect(identifyButton(t.row)).toBeNull()
    fireEvent.click(t.save())
    expect(t.recordEvent).toHaveBeenCalledOnce()

    await act(async () => finish('notReady'))
    expect(t.save().disabled).toBe(false)
    expect(t.cancel().disabled).toBe(false)
  })

  test('Cancelar closes it without recording; it opens again with nothing chosen', async () => {
    const t = await opened()

    fireEvent.change(t.select(), { target: { value: 'sp-jatai' } })
    fireEvent.click(t.cancel())

    expect(within(t.row).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull()
    expect(t.recordEvent).not.toHaveBeenCalled()
    const chip = identifyButton(t.row)
    if (chip === null) throw new Error('no chip')
    fireEvent.click(chip)
    expect(t.select().value).toBe('')
  })
})

describe('one action per row (CC1)', () => {
  // TWO_CYCLES: two capture rows without an identification, each with the trash and the chip.
  // The older is in a past cycle, so each test taps its line open first (AA16 of slice F5-2d).
  const older = () => historyRow('Captura · 04/11, 10:00')
  const newer = () => historyRow('Captura · 07/11, 10:00 · Jataí')

  test('the delete being confirmed hides that row\'s chip; Cancelar brings it back; the other capture keeps its own', async () => {
    await inHistory((store) => confirmedSite(store, TWO_CYCLES, SPECIES))
    expandCycles()
    const row = await older()
    const other = await newer()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))

    expect(identifyButton(row)).toBeNull()
    expect(identifyButton(other)).toBeTruthy()
    expect(deleteButton(other)).toBeTruthy()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.projects.cancel }))

    expect(identifyButton(row)).toBeTruthy()
    expect(deleteButton(row)).toBeTruthy()
  })

  test.each<[string, (row: HTMLElement) => void]>([
    ['Cancelar', (row) => fireEvent.click(within(row).getByRole('button', { name: ptBR.projects.cancel }))],
  ])('the picker open hides that row\'s trash; %s brings it back', async (_name, close) => {
    await inHistory((store) => confirmedSite(store, TWO_CYCLES, SPECIES))
    expandCycles()
    const row = await older()
    const other = await newer()
    const chip = identifyButton(row)
    if (chip === null) throw new Error('no chip')

    fireEvent.click(chip)

    expect(within(row).getByLabelText(ptBR.sites.speciesLabel)).toBeTruthy()
    expect(deleteButton(row)).toBeNull()
    expect(deleteButton(other)).toBeTruthy()

    close(row)

    expect(within(row).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull()
    expect(deleteButton(row)).toBeTruthy()
    expect(identifyButton(row)).toBeTruthy()
  })

  test("a delete that comes back 'invalidSequence': the alert, the trash and the chip again", async () => {
    const { voidEvent } = await inHistory((store) => confirmedSite(store, TWO_CYCLES, SPECIES))
    expandCycles()
    voidEvent.mockResolvedValue('invalidSequence')
    const row = await older()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.confirmVoid }))

    expect((await within(row).findByRole('alert')).textContent).toBe(ptBR.sites.voidBlocked)
    expect(deleteButton(row)).toBeTruthy()
    expect(identifyButton(row)).toBeTruthy()
  })

  test.each<[string, (row: HTMLElement) => void]>([
    ['the trash confirming', (row) => fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))],
    ['the picker open', (row) => fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.identifyAction }))],
  ])('%s, then a site rejection arrives and is discarded: the row has the idle trash and the chip again', async (_name, start) => {
    const { store } = await inHistory((store) => confirmedSite(store, TWO_CYCLES, SPECIES))
    expandCycles()
    const row = await older()
    start(row)

    // A sync pass rejects an item of this site: the actions go, the rows stay (E2).
    let seq = 0
    await act(async () => {
      seq = await rejected(store, recordEvent('e-6', 'INSPECTED', local(11, 12, 15, 30)))
    })
    await waitFor(() => expect(within(panel()).queryByRole('button', { name: ptBR.sites.voidAction })).toBeNull())
    expect(within(panel()).queryByRole('button', { name: ptBR.sites.identifyAction })).toBeNull()

    // The user discards it.
    await act(async () => {
      await store.discard(seq)
    })

    const capture = await older()
    expect(capture).toBe(row)
    await waitFor(() => expect(deleteButton(capture)).toBeTruthy())
    expect(capture.querySelector('.history__confirm')).toBeNull()
    expect(identifyButton(capture)).toBeTruthy()
    expect(within(capture).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull()
    const other = await newer()
    expect(deleteButton(other)).toBeTruthy()
    expect(identifyButton(other)).toBeTruthy()
  })

  test('a queued identification with the real commands: the row keeps the trash, without the chip', async () => {
    await inHistory((store) => confirmedSite(store, TWO_CYCLES, SPECIES), { commands: realCommands })
    expandCycles()
    const row = await older()

    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.identifyAction }))
    fireEvent.change(within(row).getByLabelText(ptBR.sites.speciesLabel), { target: { value: BORA.id } })
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.save }))

    const identifiedRow = await historyRow('Captura · 04/11, 10:00 · Borá')
    expect(identifyButton(identifiedRow)).toBeNull()
    expect(deleteButton(identifiedRow)).toBeTruthy()
  })
})

describe('Identificar espécie with the real commands over the fake store', () => {
  // The identification is dated by the commands' clock: 12/11 12:00 local.
  test.each<[string, LocalEvent[], string, string, string]>([
    [
      'a capture without species',
      [event('e-1', 'INSTALLED', local(11, 3)), event('e-2', 'CAPTURED', local(11, 10))],
      'Captura · 10/11, 10:00',
      'sp-jatai',
      'Jataí',
    ],
    ['a capture with its own species', CAPTURED_HISTORY, 'Captura · 10/11, 10:00 · Jataí', 'sp-mandacaia', 'Mandaçaia'],
  ])('%s: identified, the species shows and the chip goes; the identification deleted, both come back', async (_name, events, before, chosen, name) => {
    await inHistory((store) => confirmedSite(store, events, SPECIES), { commands: realCommands })
    const capture = await historyRow(before)

    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.identifyAction }))
    fireEvent.change(within(capture).getByLabelText(ptBR.sites.speciesLabel), { target: { value: chosen } })
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.save }))

    const identification = `Identificação · 12/11, 12:00 · ${name} · captura de 10/11`
    await waitFor(() => expect(historyTexts().slice(0, 2)).toEqual([identification, `Captura · 10/11, 10:00 · ${name}`]))
    expect(rowsWithIdentify()).toEqual([])

    const row = await historyRow(identification)
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.voidAction }))
    fireEvent.click(within(row).getByRole('button', { name: ptBR.sites.confirmVoid }))

    await waitFor(() => expect(historyTexts()[0]).toBe(before))
    expect(historyTexts()).not.toContain(identification)
    expect(rowsWithIdentify()).toEqual([before])
  })

  test('a LOST does not bring the chip back to the identified capture; the new capture has its own', async () => {
    const { store } = await inHistory(
      (store) => confirmedSite(store, [event('e-1', 'INSTALLED', local(11, 3)), event('e-2', 'CAPTURED', local(11, 4))], SPECIES),
      { commands: realCommands },
    )
    const capture = await historyRow('Captura · 04/11, 10:00')
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.identifyAction }))
    fireEvent.change(within(capture).getByLabelText(ptBR.sites.speciesLabel), { target: { value: JATAI.id } })
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.save }))
    await historyRow('Captura · 04/11, 10:00 · Jataí')
    expect(rowsWithIdentify()).toEqual([])

    // After the identification (dated 12/11 12:00 by the commands' clock), so the LOST and the new capture are later.
    await act(async () => {
      await store.enqueue(recordEvent('e-8', 'LOST', local(11, 13)))
    })
    await historyRow('Perda · 13/11, 10:00')
    expect(rowsWithIdentify()).toEqual([])

    await act(async () => {
      await store.enqueue(recordEvent('e-9', 'CAPTURED', local(11, 14)))
    })
    await historyRow('Captura · 14/11, 10:00')
    expect(rowsWithIdentify()).toEqual(['Captura · 14/11, 10:00'])
  })

  test('deleting a capture that has an identification: refused with voidBlocked', async () => {
    const { store } = await inHistory(
      (store) => confirmedSite(store, [...CAPTURED_HISTORY, identified('e-4', 'e-3', MANDACAIA.id, local(11, 11))], SPECIES),
      { commands: realCommands },
    )
    const capture = await historyRow('Captura · 10/11, 10:00 · Mandaçaia')

    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.voidAction }))
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.confirmVoid }))

    expect((await within(capture).findByRole('alert')).textContent).toBe(ptBR.sites.voidBlocked)
    expect(await store.queuedItems()).toEqual([])
  })
})

describe('the site at the moment of the tap (N5)', () => {
  test('Identificar espécie: recordEvent gets the site as it is at Salvar, not when the picker opened', async () => {
    const { store, recordEvent: spy } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY, SPECIES))
    const capture = await historyRow('Captura · 10/11, 10:00 · Jataí')
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.identifyAction }))

    await act(async () => {
      await store.enqueue(recordEvent('e-9', 'INSPECTED', local(11, 11)))
    })
    await historyRow('Inspeção · 11/11, 10:00')

    fireEvent.change(within(capture).getByLabelText(ptBR.sites.speciesLabel), { target: { value: 'sp-bora' } })
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.save }))

    expect(spy).toHaveBeenCalledOnce()
    expect(spy.mock.calls[0]?.[1].events.map((candidate) => candidate.id)).toEqual(['e-1', 'e-2', 'e-3', 'e-9'])
  })

  test('Apagar registro: voidEvent gets the site as it is at the confirmation', async () => {
    const { store, voidEvent } = await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
    const capture = await historyRow('Captura · 10/11, 10:00 · Jataí')
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.voidAction }))

    await act(async () => {
      await store.enqueue(recordEvent('e-9', 'INSPECTED', local(11, 11)))
    })
    await historyRow('Inspeção · 11/11, 10:00')
    fireEvent.click(within(capture).getByRole('button', { name: ptBR.sites.confirmVoid }))

    expect(voidEvent.mock.calls[0]?.[1].events.map((candidate) => candidate.id)).toEqual(['e-1', 'e-2', 'e-3', 'e-9'])
  })
})

describe('the record form (slice F5-2b; the cases of the deleted Record screen, slice F3-3a)', () => {
  // INSTALLED 03/11: status ARMED, so every recordable type but COLLECTED is offered.
  const ARMED = [event('e-1', 'INSTALLED', local(11, 3))]

  const formPanel = (type: RecordableType) => screen.getByRole('region', { name: ptBR.sites.recordTitles[type] })
  const typeButton = (type: RecordableType) => within(panel()).getByRole('button', { name: ptBR.sites.eventTypes[type] })
  const slideMark = (region: HTMLElement) => region.querySelector('.site-panel__content')?.getAttribute('data-slide') ?? null

  /** setup, then the form for this type opened from its type button. */
  async function inForm(
    type: RecordableType,
    prepare: (store: LocalStore) => Promise<void> = (store) => confirmedSite(store, ARMED, SPECIES),
    options: SetupOptions = {},
  ) {
    const t = await setup(prepare, options)
    fireEvent.click(typeButton(type))
    const form = () => formPanel(type)
    return {
      ...t,
      form,
      save: () => within(form()).getByRole<HTMLButtonElement>('button', { name: ptBR.sites.save }),
      close: () => within(form()).getByRole<HTMLButtonElement>('button', { name: ptBR.projects.cancel }),
      species: () => within(form()).getByLabelText<HTMLSelectElement>(ptBR.sites.speciesLabel),
    }
  }

  test('the title for the type, the site name under it; the title focused; no status, types or records', async () => {
    const t = await inForm('INSPECTED')

    const heading = within(t.form()).getByRole('heading', { level: 2, name: 'Registrar inspeção' })
    expect(document.activeElement).toBe(heading)
    expect(within(t.form()).getByText('Isca 1')).toBeTruthy()
    expect(within(t.form()).queryByText('Armada · desde 03/11')).toBeNull()
    expect(within(t.form()).queryByRole('heading', { name: ptBR.sites.recordHeading })).toBeNull()
    expect(within(t.form()).queryByRole('list')).toBeNull()
    expect(t.onRecordingChange.mock.calls).toEqual([[true]])
  })

  test('BB1 (n2): the X is named "Cancelar" and is the only "Cancelar"; then the date link and Salvar', async () => {
    const t = await inForm('INSPECTED')

    expect(within(t.form()).getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual([
      ptBR.projects.cancel,
      ptBR.sites.changeDate,
      ptBR.sites.save,
    ])
    expect(t.close().classList.contains('stack-panel__close')).toBe(true)
  })

  describe('leaving it (n1)', () => {
    test('the X: compact, the focus on the type button that opened it; nothing recorded', async () => {
      const t = await inForm('INSPECTED')

      fireEvent.click(t.close())

      expect(panel().classList.contains('site-panel--record')).toBe(false)
      expect(historyButton()).toBeTruthy()
      expect(document.activeElement).toBe(typeButton('INSPECTED'))
      expect(t.onClose).not.toHaveBeenCalled()
      expect(t.recordEvent).not.toHaveBeenCalled()
      expect(t.onRecordingChange.mock.calls).toEqual([[true], [false]])
    })

    test('Escape: compact, the focus on the type button; onClose not called', async () => {
      const t = await inForm('CAPTURED')

      fireEvent.keyDown(t.species(), { key: 'Escape' })

      expect(historyButton()).toBeTruthy()
      expect(document.activeElement).toBe(typeButton('CAPTURED'))
      expect(t.onClose).not.toHaveBeenCalled()
      expect(t.onRecordingChange.mock.calls).toEqual([[true], [false]])
    })

    test('the X when the type is no longer offered (a capture synced from another device): the focus on the title', async () => {
      const t = await inForm('CAPTURED')
      // The site can still record (Capturada offers Perda, Coleta, Inspeção), so the form stays
      // (DD1 is only for canRecord): only "Captura" is gone.
      await act(async () => {
        await confirmedSite(t.store, [...ARMED, event('e-2', 'CAPTURED', local(11, 10))], SPECIES)
      })
      // Nothing in the form shows the status; the types after the X say the sync arrived.
      expect(t.form()).toBeTruthy()

      fireEvent.click(t.close())

      expect(typeButtons()).toEqual(['Perda', 'Coleta', 'Inspeção'])
      expect(document.activeElement).toBe(title())
    })

    test("'queued': compact, the focus on the title", async () => {
      const t = await inForm('INSPECTED')

      fireEvent.click(t.save())

      // The focus moves in an effect after the commit: waited on, not only the compact content.
      await waitFor(() => expect(document.activeElement).toBe(title()))
      expect(historyButton()).toBeTruthy()
      expect(t.onRecordingChange.mock.calls).toEqual([[true], [false]])
    })
  })

  describe('DD1: the site can no longer record while it is open (canRecord)', () => {
    /** The date link opened and filled in the form. */
    function fillDate(form: HTMLElement) {
      fireEvent.click(within(form).getByRole('button', { name: ptBR.sites.changeDate }))
      fireEvent.change(within(form).getByLabelText(ptBR.sites.dateLabel), { target: { value: '2026-11-05T08:15' } })
    }

    test('(d1) a site rejection: compact with its box, no form, the focus on the title, the mark "back"; nothing recorded', async () => {
      const t = await inForm('CAPTURED')
      fireEvent.change(t.species(), { target: { value: 'sp-jatai' } })
      fillDate(t.form())

      await act(async () => {
        await rejected(t.store, recordEvent('e-9', 'ACTIVITY', local(11, 12, 15, 30)))
      })

      // The focus moves in an effect after the commit: waited on, not only the compact content.
      await waitFor(() => expect(document.activeElement).toBe(title()))
      expect(screen.queryByRole('region', { name: ptBR.sites.recordTitles.CAPTURED })).toBeNull()
      expect(panel().classList.contains('site-panel--record')).toBe(false)
      expect(within(panel()).getByText('Não foi possível salvar: Atividade de 12/11, 15:30.')).toBeTruthy()
      expect(within(panel()).getByText(ptBR.map.panelRejectionHint)).toBeTruthy()
      expect(typeButtons()).toEqual([])
      expect(slideMark(panel())).toBe('back')
      expect(t.recordEvent).not.toHaveBeenCalled()
      // Not told: the map screen derives it from canRecord (task 3).
      expect(t.onRecordingChange.mock.calls).toEqual([[true]])
    })

    test.each<[string, () => { prepare: (store: LocalStore) => Promise<void>; arrive: (store: LocalStore) => Promise<void> }, string]>([
      [
        'a project rejection',
        () => {
          let projectSeq = 0
          return {
            prepare: async (store) => {
              projectSeq = (await store.enqueue({ kind: 'createProject', projectId: P, name: 'Apiário' })).seq
              await pendingSite(store)
            },
            arrive: (store) => store.markRejected(projectSeq, REJECTION),
          }
        },
        ptBR.sites.projectRejected,
      ],
      [
        'an invalid history',
        () => ({
          prepare: (store) => confirmedSite(store, ARMED, SPECIES),
          arrive: (store) => confirmedSite(store, [...ARMED, event('e-2', 'LOST', local(11, 4))], SPECIES),
        }),
        'Histórico inválido · desde 04/11',
      ],
    ])('(d2) %s: compact, no form, the focus on the title, the mark "back"; nothing recorded', async (_name, scenario, shown) => {
      const { prepare, arrive } = scenario()
      const t = await inForm('CAPTURED', prepare)
      fillDate(t.form())

      await act(async () => {
        await arrive(t.store)
      })

      await waitFor(() => expect(document.activeElement).toBe(title()))
      expect(screen.queryByRole('region', { name: ptBR.sites.recordTitles.CAPTURED })).toBeNull()
      expect(within(panel()).getByText(shown)).toBeTruthy()
      expect(typeButtons()).toEqual([])
      expect(slideMark(panel())).toBe('back')
      expect(t.recordEvent).not.toHaveBeenCalled()
      expect(t.onRecordingChange.mock.calls).toEqual([[true]])
    })
  })

  describe('species', () => {
    test('no picker for anything but a capture; the event has only its type', async () => {
      const t = await inForm('INSPECTED')

      expect(within(t.form()).queryByLabelText(ptBR.sites.speciesLabel)).toBeNull()
      fireEvent.click(t.save())

      expect(t.recordEvent).toHaveBeenCalledOnce()
      const [projectId, recordedSite, newEvent] = t.recordEvent.mock.calls[0] ?? []
      expect([projectId, recordedSite?.id]).toEqual([P, 's-1'])
      expect(newEvent).toEqual({ type: 'INSPECTED', occurredAt: null })
    })

    test('"Ainda não sei" first and selected; then every species by common name', async () => {
      const t = await inForm('CAPTURED')

      expect(t.species().value).toBe('')
      expect([...t.species().options].map((option) => option.textContent)).toEqual([
        ptBR.sites.speciesUnknown,
        'Borá (Tetragona clavipes)',
        'Jataí (Tetragonisca angustula)',
        'Mandaçaia (Melipona quadrifasciata)',
      ])
    })

    test('left at "Ainda não sei": speciesId null; the date link closed: occurredAt null', async () => {
      const t = await inForm('CAPTURED')

      fireEvent.click(t.save())

      expect(t.recordEvent.mock.calls[0]?.[2]).toEqual({ type: 'CAPTURED', speciesId: null, occurredAt: null })
    })

    test('a chosen species: its id', async () => {
      const t = await inForm('CAPTURED')

      fireEvent.change(t.species(), { target: { value: 'sp-jatai' } })
      fireEvent.click(t.save())

      expect(t.recordEvent.mock.calls[0]?.[2]).toEqual({ type: 'CAPTURED', speciesId: 'sp-jatai', occurredAt: null })
    })

    test('no species synced: only "Ainda não sei"', async () => {
      const t = await inForm('CAPTURED', (store) => confirmedSite(store, ARMED, []))

      expect([...t.species().options].map((option) => option.textContent)).toEqual([ptBR.sites.speciesUnknown])
    })
  })

  describe('Salvar', () => {
    test('the date link opened and filled gives the converted instant; the input has no max (EE2)', async () => {
      const t = await inForm('INSPECTED')

      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))
      const input = within(t.form()).getByLabelText<HTMLInputElement>(ptBR.sites.dateLabel)
      expect(input.hasAttribute('max')).toBe(false)
      fireEvent.change(input, { target: { value: '2026-11-05T08:15' } })
      fireEvent.click(t.save())

      expect(t.recordEvent.mock.calls[0]?.[2].occurredAt).toBe(toHistoryInstant(new Date(2026, 10, 5, 8, 15).toISOString()))
    })

    test("(EE2) a future date is not blocked by the input: recordEvent gets it, and 'dateInFuture' shows the app's text", async () => {
      const t = await inForm('INSPECTED')
      t.recordEvent.mockImplementation(async () => 'dateInFuture')

      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))
      fireEvent.change(within(t.form()).getByLabelText(ptBR.sites.dateLabel), { target: { value: '2999-01-10T08:15' } })
      fireEvent.click(t.save())

      expect(t.recordEvent.mock.calls[0]?.[2].occurredAt).toBe(toHistoryInstant(new Date(2999, 0, 10, 8, 15).toISOString()))
      expect((await screen.findByRole('alert')).textContent).toBe(ptBR.sites.dateInFuture)
      expect(t.onRecordingChange.mock.calls).toEqual([[true]])
    })

    test.each<[string, () => Promise<RecordOutcome | DateOutcome>, string]>([
      ['a refused sequence without a reason', async () => PLAIN_REFUSAL, ptBR.sites.invalidSequence],
      // (r3) DD3: each reason in its words, the dates as "DD/MM, HH:mm"; since the fixes of slice
      // F5-2c (FF1) the words also depend on the type being recorded, a capture here.
      [
        '(r3) before the installation',
        async () => ({ kind: 'invalidSequence', reason: { kind: 'beforeInstallation', installedAt: local(11, 3, 9, 5) } }),
        'A isca foi instalada em 03/11, 09:05. Escolha uma data depois disso.',
      ],
      [
        '(r3) not allowed at that date',
        async () => ({ kind: 'invalidSequence', reason: { kind: 'notAllowed', status: 'EMPTY', since: local(11, 20, 17, 45) } }),
        'Não dá para registrar uma captura nessa data: a isca já tinha saído do ponto em 20/11, 17:45. Escolha outra data.',
      ],
      [
        '(r3) breaks a later event',
        async () => ({ kind: 'invalidSequence', reason: { kind: 'breaksLater', type: 'ACTIVITY', occurredAt: local(12, 2, 10, 15) } }),
        'Com essa data, esta captura ficaria antes da atividade de 02/12, 10:15, e uma atividade não pode vir logo depois de uma captura. Escolha outra data ou apague antes a atividade.',
      ],
      // (t2) of the fixes of slice F5-2c: which side of the date window, and the save failure, as they come out.
      ["(t2) 'dateInFuture'", async () => 'dateInFuture', 'Essa data e hora estão no futuro. Escolha uma data passada ou toque em "usar agora".'],
      ["(t2) 'dateTooEarly'", async () => 'dateTooEarly', 'Essa data é anterior a 2000. Confira o ano.'],
      ["(t2) 'notReady'", async () => 'notReady', 'Não foi possível salvar no celular. Tente de novo.'],
      [
        'a rejected promise',
        async () => {
          throw new Error('enqueue failed')
        },
        ptBR.sites.saveFailed,
      ],
    ])('%s: its alert above the panel (EE4), everything kept, Salvar enabled again', async (_name, outcome, text) => {
      const t = await inForm('CAPTURED')
      t.recordEvent.mockImplementation(outcome)
      fireEvent.change(t.species(), { target: { value: 'sp-jatai' } })
      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))
      fireEvent.change(within(t.form()).getByLabelText(ptBR.sites.dateLabel), { target: { value: '2026-11-05T08:15' } })

      fireEvent.click(t.save())

      expect((await screen.findByRole('alert')).textContent).toBe(text)
      expect(t.species().value).toBe('sp-jatai')
      expect(within(t.form()).getByLabelText<HTMLInputElement>(ptBR.sites.dateLabel).value).toBe('2026-11-05T08:15')
      expect(t.save().disabled).toBe(false)
      expect(t.onRecordingChange.mock.calls).toEqual([[true]])
    })

    test('disabled while recordEvent is in flight: a double tap records one event', async () => {
      const t = await inForm('INSPECTED')
      let finish: (outcome: RecordOutcome) => void = () => {}
      t.recordEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)))

      fireEvent.click(t.save())
      expect(t.save().disabled).toBe(true)
      fireEvent.click(t.save())
      expect(t.recordEvent).toHaveBeenCalledOnce()

      await act(async () => finish('notReady'))
      expect(t.save().disabled).toBe(false)
    })

    test('with the real commands over the fake store: the record shows in compact', async () => {
      await inForm('INSPECTED', (store) => confirmedSite(store, ARMED, SPECIES), { commands: realCommands })

      fireEvent.click(screen.getByRole('button', { name: ptBR.sites.save }))

      await waitFor(() => expect(recentRows().map(recentText)).toEqual(['Inspeção · 12/11, 12:00', 'Instalação · 03/11, 10:00']))
    })
  })

  test('(r3) with the real commands: a capture dated before the installation says when the site was installed; nothing queued', async () => {
    const t = await inForm('CAPTURED', (store) => confirmedSite(store, ARMED, SPECIES), { commands: realCommands })
    fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))
    fireEvent.change(within(t.form()).getByLabelText(ptBR.sites.dateLabel), { target: { value: '2026-10-30T08:00' } })

    fireEvent.click(t.save())

    expect((await screen.findByRole('alert')).textContent).toBe('A isca foi instalada em 03/11, 10:00. Escolha uma data depois disso.')
    expect(await t.store.queuedItems()).toEqual([])
  })

  // (t2) of the fixes of slice F5-2c (FF1): each refusal in plain words, through the real
  // commands over the fake store, the clock at 04/12 12:00 local. The site's history, the type
  // recorded and the date typed give the reason; nothing is queued.
  describe('(t2) with the real commands: why the date is refused, in plain words', () => {
    const at = (month: number, day: number, hour = 8) => event(`e-${month}-${day}`, 'INSTALLED', local(month, day, hour))
    const on = (type: BaitSiteEventType, month: number, day: number, hour = 8) => ({ ...at(month, day, hour), type })
    // Captured 22/11, lost 24/11, installed again 28/11: ARMED.
    const LOST_THEN_ARMED = [at(11, 20), on('CAPTURED', 11, 22), on('LOST', 11, 24), at(11, 28)]

    test.each<[string, RecordableType, LocalEvent[], string, string]>([
      [
        '(1) an installation while one is installed',
        'INSTALLED',
        [at(11, 20), on('REMOVED', 11, 28)],
        '2026-11-25T08:00',
        'Não dá para registrar uma instalação nessa data: já havia uma isca instalada neste ponto. Escolha outra data.',
      ],
      [
        '(2) a removal while the bait had a capture',
        'REMOVED',
        [at(11, 20), on('CAPTURED', 11, 28), on('LOST', 11, 30)],
        '2026-11-29T08:00',
        'Não dá para registrar uma retirada nessa data: a isca tinha uma captura, de 28/11, 08:00 (isca com captura sai pela coleta). Escolha outra data.',
      ],
      [
        '(3) a capture after the bait left the site',
        'CAPTURED',
        [at(11, 20), on('REMOVED', 11, 28), at(12, 1)],
        '2026-11-29T08:00',
        'Não dá para registrar uma captura nessa data: a isca já tinha saído do ponto em 28/11, 08:00. Escolha outra data.',
      ],
      [
        '(4) a collection before any capture',
        'COLLECTED',
        [at(11, 25), on('CAPTURED', 11, 29)],
        '2026-11-27T08:00',
        'Não dá para registrar uma coleta nessa data: a isca ainda não tinha captura. Escolha outra data.',
      ],
      [
        '(5) an activity while the bait had a capture',
        'ACTIVITY',
        LOST_THEN_ARMED,
        '2026-11-23T08:00',
        'Não dá para registrar uma atividade nessa data: a isca já tinha uma captura, de 22/11, 08:00. Escolha outra data.',
      ],
      [
        '(6) an activity after the capture was lost',
        'ACTIVITY',
        LOST_THEN_ARMED,
        '2026-11-26T08:00',
        'Não dá para registrar uma atividade nessa data: a captura tinha se perdido em 24/11, 08:00. Escolha outra data.',
      ],
      [
        'breaksLater: a loss before a collection',
        'LOST',
        [at(11, 20), on('CAPTURED', 11, 25), on('COLLECTED', 11, 30, 10), at(12, 1), on('CAPTURED', 12, 2)],
        '2026-11-28T08:00',
        'Com essa data, esta perda ficaria antes da coleta de 30/11, 10:00, e uma coleta não pode vir logo depois de uma perda. Escolha outra data ou apague antes a coleta.',
      ],
    ])('%s', async (_name, type, events, typed, text) => {
      const t = await inForm(type, (store) => confirmedSite(store, events, SPECIES), {
        commands: (store) => realCommands(store, new Date(2026, 11, 4, 12, 0)),
      })
      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))
      fireEvent.change(within(t.form()).getByLabelText(ptBR.sites.dateLabel), { target: { value: typed } })

      fireEvent.click(t.save())

      expect((await screen.findByRole('alert')).textContent).toBe(text)
      expect(await t.store.queuedItems()).toEqual([])
    })
  })

  // (t4) of the fixes of slice F5-2c (FF2): the box speaks of what was tried, so it goes as soon
  // as the date or the species changes; not by itself.
  describe('(t4) FF2: a change to the form removes the box', () => {
    /** A capture form with a date typed, then a Salvar that recordEvent refuses: the box shown. */
    async function refused() {
      const t = await inForm('CAPTURED')
      t.recordEvent.mockImplementation(async () => PLAIN_REFUSAL)
      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))
      const dateInput = () => within(t.form()).getByLabelText<HTMLInputElement>(ptBR.sites.dateLabel)
      fireEvent.change(dateInput(), { target: { value: '2026-11-05T08:15' } })
      fireEvent.click(t.save())
      expect((await screen.findByRole('alert')).textContent).toBe(ptBR.sites.invalidSequence)
      return { ...t, dateInput }
    }

    test('typing a new date', async () => {
      const t = await refused()

      fireEvent.change(t.dateInput(), { target: { value: '2026-11-06T08:15' } })

      expect(screen.queryByRole('alert')).toBeNull()
    })

    test('"usar agora"', async () => {
      const t = await refused()

      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.useNow }))

      expect(screen.queryByRole('alert')).toBeNull()
    })

    test('changing the species', async () => {
      const t = await refused()

      fireEvent.change(t.species(), { target: { value: 'sp-jatai' } })

      expect(screen.queryByRole('alert')).toBeNull()
    })

    test('nothing: the box stays, also after a while', async () => {
      await refused()

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
      })

      expect(screen.queryByRole('alert')).toBeTruthy()
    })

    test('opening the date field without changing the value: the box stays', async () => {
      const t = await inForm('INSPECTED')
      t.recordEvent.mockImplementation(async () => PLAIN_REFUSAL)
      fireEvent.click(t.save())
      await screen.findByRole('alert')

      fireEvent.click(within(t.form()).getByRole('button', { name: ptBR.sites.changeDate }))

      expect(screen.queryByRole('alert')).toBeTruthy()
    })
  })

  describe("(g3) EE4: the form's failure is a box of its own, just above the panel", () => {
    /** The form for an inspection, then a Salvar that recordEvent refuses: the box shown. */
    async function refused() {
      const t = await inForm('INSPECTED')
      t.recordEvent.mockImplementation(async () => PLAIN_REFUSAL)
      fireEvent.click(t.save())
      const alert = await screen.findByRole('alert')
      return { ...t, alert }
    }

    test("the text in a role=\"alert\" outside the panel's section, as the section's previous sibling", async () => {
      const t = await refused()

      expect(t.alert.textContent).toBe(ptBR.sites.invalidSequence)
      expect(t.form().contains(t.alert)).toBe(false)
      expect(t.form().previousElementSibling).toBe(t.alert)
      expect(t.alert.classList.contains('site-panel-alert')).toBe(true)
    })

    test('the X removes it', async () => {
      const t = await refused()

      fireEvent.click(t.close())

      expect(screen.queryByRole('alert')).toBeNull()
    })

    test('Escape removes it', async () => {
      const t = await refused()

      fireEvent.keyDown(t.save(), { key: 'Escape' })

      expect(screen.queryByRole('alert')).toBeNull()
    })

    test('a new Salvar removes it as the save starts; queued, the form closes', async () => {
      const t = await refused()
      let finish: (outcome: RecordOutcome) => void = () => {}
      t.recordEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)))

      fireEvent.click(t.save())
      expect(screen.queryByRole('alert')).toBeNull()

      await act(async () => finish('queued'))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(historyButton()).toBeTruthy()
    })

    test('DD1 (a rejection arriving while the form is open) removes it', async () => {
      const t = await refused()

      await act(async () => {
        await rejected(t.store, recordEvent('e-9', 'ACTIVITY', local(11, 12, 15, 30)))
      })

      await waitFor(() => expect(document.activeElement).toBe(title()))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    test('refused, the X, the same type opened again: no box (it does not survive a change of mode)', async () => {
      const t = await refused()

      fireEvent.click(t.close())
      fireEvent.click(typeButton('INSPECTED'))

      expect(t.form()).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  describe('a result that arrives after the form closed (decision L7)', () => {
    async function savedThenCancelled() {
      const t = await inForm('INSPECTED')
      let finish: (outcome: RecordOutcome) => void = () => {}
      t.recordEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)))
      fireEvent.click(t.save())
      fireEvent.keyDown(t.save(), { key: 'Escape' })
      expect(historyButton()).toBeTruthy()
      return { ...t, finish }
    }

    test("'queued': nothing happens; the focus stays on the type button", async () => {
      const t = await savedThenCancelled()

      await act(async () => t.finish('queued'))

      expect(document.activeElement).toBe(typeButton('INSPECTED'))
      expect(t.onRecordingChange.mock.calls).toEqual([[true], [false]])
    })

    test("'queued' while the form is open again: the new form stays", async () => {
      const t = await savedThenCancelled()
      fireEvent.click(typeButton('INSPECTED'))

      await act(async () => t.finish('queued'))

      expect(t.form()).toBeTruthy()
      expect(t.onRecordingChange.mock.calls).toEqual([[true], [false], [true]])
    })

    test("'notReady': no alert and no React warning", async () => {
      const consoleError = vi.spyOn(console, 'error')
      try {
        const t = await savedThenCancelled()

        await act(async () => t.finish('notReady'))

        expect(screen.queryByRole('alert')).toBeNull()
        expect(consoleError).not.toHaveBeenCalled()
        expect(t.onRecordingChange.mock.calls).toEqual([[true], [false]])
      } finally {
        consoleError.mockRestore()
      }
    })

    test("the panel unmounted (the map closed it): 'queued' and 'notReady' change nothing and warn nothing", async () => {
      const consoleError = vi.spyOn(console, 'error')
      try {
        const t = await inForm('INSPECTED')
        let finish: (outcome: RecordOutcome) => void = () => {}
        t.recordEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)))
        fireEvent.click(t.save())
        t.unmount()

        await act(async () => finish('queued'))

        expect(t.onRecordingChange.mock.calls).toEqual([[true]])
        expect(consoleError).not.toHaveBeenCalled()
      } finally {
        consoleError.mockRestore()
      }
    })
  })

  test('Salvar sends the site as it is at the tap, not as it was when the form opened (N5)', async () => {
    const t = await inForm('INSPECTED')

    // A sync brings a new confirmed ACTIVITY and a new name (the only thing the form shows of
    // the site, so the test waits on what is on screen, not on a timer).
    await act(async () => {
      await t.store.replaceProjectSnapshot(P, {
        baitSites: [site('s-1', 'Isca 1 (ipê)')],
        events: [...ARMED, event('e-2', 'ACTIVITY', local(11, 4))],
        species: SPECIES,
      })
    })
    expect(await within(t.form()).findByText('Isca 1 (ipê)')).toBeTruthy()

    fireEvent.click(t.save())

    expect(t.recordEvent).toHaveBeenCalledOnce()
    expect(t.recordEvent.mock.calls[0]?.[1].events.map((candidate) => candidate.id)).toEqual(['e-1', 'e-2'])
  })

  describe('BB5: the slide marks (n7)', () => {
    test('none on mount; compact → form and compact → history "in"; form → compact and history → compact "back"', async () => {
      await setup((store) => confirmedSite(store, ARMED, SPECIES))
      expect(slideMark(panel())).toBeNull()

      fireEvent.click(typeButton('INSPECTED'))
      expect(slideMark(formPanel('INSPECTED'))).toBe('in')

      fireEvent.click(within(formPanel('INSPECTED')).getByRole('button', { name: ptBR.projects.cancel }))
      expect(slideMark(panel())).toBe('back')

      openHistory()
      expect(slideMark(panel())).toBe('in')

      fireEvent.click(within(panel()).getByRole('button', { name: ptBR.map.closeHistory }))
      expect(slideMark(panel())).toBe('back')
    })

    test('Salvar back to compact: "back"', async () => {
      const t = await inForm('INSPECTED')

      fireEvent.click(t.save())

      await waitFor(() => expect(historyButton()).toBeTruthy())
      expect(slideMark(panel())).toBe('back')
    })

    test('the history keeps its layout: the list is inside the content box, still the only list', async () => {
      await setup((store) => confirmedSite(store, CAPTURED_HISTORY))
      openHistory()

      const box = panel().querySelector('.site-panel__content')
      expect(box?.parentElement).toBe(panel())
      expect(box?.contains(within(panel()).getByRole('list'))).toBe(true)
      expect(panel().querySelectorAll('ul')).toHaveLength(1)
    })
  })

  describe('EE1: the focus after a change of mode asks for no scroll (f3)', () => {
    // The new content slides in from the side; a focus that scrolls would move the card
    // sideways (Safari) and snap it back at the end. The spy is set after the mount, whose focus
    // on the title is not part of a slide.

    /** The options of each focus() call made on this element since the spy was set or cleared. */
    function focusCalls(focus: MockInstance<HTMLElement['focus']>, element: HTMLElement) {
      return focus.mock.calls.filter((_call, index) => focus.mock.contexts[index] === element)
    }

    test('the title: compact → form and compact → history', async () => {
      await setup((store) => confirmedSite(store, ARMED, SPECIES))
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      try {
        fireEvent.click(typeButton('INSPECTED'))
        const heading = within(formPanel('INSPECTED')).getByRole('heading', { level: 2, name: 'Registrar inspeção' })
        expect(document.activeElement).toBe(heading)
        expect(focusCalls(focus, heading)).toEqual([[{ preventScroll: true }]])

        fireEvent.click(within(formPanel('INSPECTED')).getByRole('button', { name: ptBR.projects.cancel }))
        focus.mockClear()
        openHistory()
        expect(document.activeElement).toBe(title())
        expect(focusCalls(focus, title())).toEqual([[{ preventScroll: true }]])
      } finally {
        focus.mockRestore()
      }
    })

    test('the type button: form → compact by the X', async () => {
      const t = await inForm('INSPECTED')
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      try {
        fireEvent.click(t.close())

        expect(document.activeElement).toBe(typeButton('INSPECTED'))
        expect(focusCalls(focus, typeButton('INSPECTED'))).toEqual([[{ preventScroll: true }]])
      } finally {
        focus.mockRestore()
      }
    })

    test('the history button: history → compact', async () => {
      await inHistory((store) => confirmedSite(store, CAPTURED_HISTORY))
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      try {
        fireEvent.click(within(panel()).getByRole('button', { name: ptBR.map.closeHistory }))

        expect(document.activeElement).toBe(historyButton())
        expect(focusCalls(focus, historyButton())).toEqual([[{ preventScroll: true }]])
      } finally {
        focus.mockRestore()
      }
    })
  })
})
