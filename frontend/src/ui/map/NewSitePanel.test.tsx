import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { toHistoryInstant } from '../../core/historyOrder'
import type { DateOutcome, LocalCommands } from '../../core/localCommands'
import type { SubmitOutcome } from '../../core/localSession'
import { ptBR } from '../i18n/pt-BR'
import NewSitePanel from './NewSitePanel'

// The cases of the former New site screen (slice F3-2) that are not about the GPS, moved here
// with the form (slice F5-1). The point is whatever pointAt gives: the crosshair's, in MapScreen.

const P = 'p-1'
const POINT = { latitude: -27.5, longitude: -49.5 }

function setup(point: { latitude: number; longitude: number } | null = POINT) {
  const createBaitSite = vi.fn<LocalCommands['createBaitSite']>(async () => 'queued')
  const pointAt = vi.fn(() => point)
  const onClose = vi.fn<() => void>()
  const onSaved = vi.fn<() => void>()
  const { unmount } = render(
    <NewSitePanel
      projectId={P}
      suggestedName="Isca 3"
      commands={{ createBaitSite }}
      pointAt={pointAt}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
  return {
    createBaitSite,
    pointAt,
    onClose,
    onSaved,
    unmount,
    save: () => screen.getByRole<HTMLButtonElement>('button', { name: ptBR.sites.save }),
    name: () => screen.getByLabelText<HTMLInputElement>(ptBR.sites.nameLabel),
  }
}

test('a region named "Novo ponto"; its title has the focus, not the name; "Isca N" in the name, required', () => {
  const t = setup()

  const title = screen.getByRole('heading', { name: ptBR.sites.newSite })
  expect(screen.getByRole('region', { name: ptBR.sites.newSite })).toBeTruthy()
  expect(document.activeElement).toBe(title)
  expect(t.name().value).toBe('Isca 3')
  expect(t.name().required).toBe(true)
  expect(t.save().disabled).toBe(false)
})

test('the X and Escape call onClose', () => {
  const t = setup()

  fireEvent.click(screen.getByRole('button', { name: ptBR.map.panelClose }))
  fireEvent.keyDown(t.name(), { key: 'Escape' })

  expect(t.onClose).toHaveBeenCalledTimes(2)
})

describe('Salvar', () => {
  test('sends the point, the name exactly as typed and no accuracy; the date link closed gives occurredAt null', async () => {
    const t = setup()

    fireEvent.change(t.name(), { target: { value: '  Ipê grande ' } })
    fireEvent.click(t.save())

    expect(t.pointAt).toHaveBeenCalledOnce()
    expect(t.createBaitSite).toHaveBeenCalledExactlyOnceWith({
      projectId: P,
      name: '  Ipê grande ',
      latitude: POINT.latitude,
      longitude: POINT.longitude,
      locationAccuracyM: null,
      occurredAt: null,
    })
    await waitFor(() => expect(t.onSaved).toHaveBeenCalledOnce())
  })

  test('the date link opened and filled gives the converted instant; the input has no max (EE2)', () => {
    const t = setup()

    fireEvent.click(screen.getByRole('button', { name: ptBR.sites.changeDate }))
    const input = screen.getByLabelText<HTMLInputElement>(ptBR.sites.dateLabel)
    expect(input.value).toBe('')
    expect(input.hasAttribute('max')).toBe(false)
    fireEvent.change(input, { target: { value: '2026-01-10T08:15' } })
    fireEvent.click(t.save())

    const expected = toHistoryInstant(new Date(2026, 0, 10, 8, 15).toISOString())
    expect(expected).not.toBeNull()
    expect(t.createBaitSite.mock.calls[0]?.[0].occurredAt).toBe(expected)
  })

  test('the date link opened but left empty, or closed again with "usar agora", gives null', async () => {
    const t = setup()
    t.createBaitSite.mockResolvedValue('notReady')

    fireEvent.click(screen.getByRole('button', { name: ptBR.sites.changeDate }))
    fireEvent.click(t.save())
    await screen.findByRole('alert')

    fireEvent.change(screen.getByLabelText(ptBR.sites.dateLabel), { target: { value: '2026-01-10T08:15' } })
    fireEvent.click(screen.getByRole('button', { name: ptBR.sites.useNow }))
    expect(screen.queryByLabelText(ptBR.sites.dateLabel)).toBeNull()
    await waitFor(() => expect(t.save().disabled).toBe(false))
    fireEvent.click(t.save())

    expect(t.createBaitSite.mock.calls.map((call) => call[0].occurredAt)).toEqual([null, null])
  })

  test('disabled while createBaitSite is in flight: a double tap queues one site', async () => {
    const t = setup()
    let finish: (outcome: SubmitOutcome) => void = () => {}
    t.createBaitSite.mockReturnValue(new Promise((resolve) => (finish = resolve)))

    fireEvent.click(t.save())
    expect(t.save().disabled).toBe(true)
    fireEvent.click(t.save())
    expect(t.createBaitSite).toHaveBeenCalledOnce()

    finish('notReady')
    await waitFor(() => expect(t.save().disabled).toBe(false))
  })

  test("'notReady' shows the alert and stays, with the name kept", async () => {
    const t = setup()
    t.createBaitSite.mockResolvedValue('notReady')
    fireEvent.change(t.name(), { target: { value: 'Ipê' } })

    fireEvent.click(t.save())

    // (t2) of the fixes of slice F5-2c: the text as it comes out.
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível salvar no celular. Tente de novo.')
    expect(t.onSaved).not.toHaveBeenCalled()
    expect(t.name().value).toBe('Ipê')
    await waitFor(() => expect(t.save().disabled).toBe(false))
  })

  test('a rejected createBaitSite shows the alert and stays', async () => {
    const t = setup()
    t.createBaitSite.mockRejectedValue(new Error('enqueue failed'))

    fireEvent.click(t.save())

    expect((await screen.findByRole('alert')).textContent).toBe(ptBR.sites.saveFailed)
    expect(t.onSaved).not.toHaveBeenCalled()
    expect(t.name().value).toBe('Isca 3')
  })

  // (t2) of the fixes of slice F5-2c: which side of the window, as the command said it.
  test.each<[DateOutcome, string]>([
    ['dateInFuture', 'Essa data e hora estão no futuro. Escolha uma data passada ou toque em "usar agora".'],
    ['dateTooEarly', 'Essa data é anterior a 2000. Confira o ano.'],
  ])("'%s' shows its alert and stays, with the name kept", async (outcome, text) => {
    const t = setup()
    t.createBaitSite.mockResolvedValue(outcome)
    fireEvent.change(t.name(), { target: { value: 'Ipê' } })

    fireEvent.click(t.save())

    expect((await screen.findByRole('alert')).textContent).toBe(text)
    expect(t.onSaved).not.toHaveBeenCalled()
    expect(t.name().value).toBe('Ipê')
    await waitFor(() => expect(t.save().disabled).toBe(false))
  })

  test("(EE2) a future date is not blocked by the input: createBaitSite gets it, and 'dateInFuture' shows the app's text", async () => {
    const t = setup()
    t.createBaitSite.mockResolvedValue('dateInFuture')

    fireEvent.click(screen.getByRole('button', { name: ptBR.sites.changeDate }))
    fireEvent.change(screen.getByLabelText(ptBR.sites.dateLabel), { target: { value: '2999-01-10T08:15' } })
    fireEvent.click(t.save())

    expect(t.createBaitSite.mock.calls[0]?.[0].occurredAt).toBe(toHistoryInstant(new Date(2999, 0, 10, 8, 15).toISOString()))
    expect((await screen.findByRole('alert')).textContent).toBe(ptBR.sites.dateInFuture)
    expect(t.onSaved).not.toHaveBeenCalled()
  })

  test('no map point (no map yet): the alert, and nothing queued', () => {
    const t = setup(null)

    fireEvent.click(t.save())

    expect(screen.getByRole('alert').textContent).toBe(ptBR.sites.saveFailed)
    expect(t.createBaitSite).not.toHaveBeenCalled()
    expect(t.save().disabled).toBe(false)
  })
})

describe('a result that arrives after the panel closed (decision L7)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function savedThenClosed() {
    const t = setup()
    let finish: (outcome: SubmitOutcome) => void = () => {}
    t.createBaitSite.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    fireEvent.click(t.save())
    t.unmount()
    return { ...t, finish }
  }

  test("'queued': onSaved is not called", async () => {
    const t = savedThenClosed()

    await act(async () => t.finish('queued'))

    expect(t.onSaved).not.toHaveBeenCalled()
  })

  test("'notReady': no alert and no React warning", async () => {
    const consoleError = vi.spyOn(console, 'error')
    const t = savedThenClosed()

    await act(async () => t.finish('notReady'))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(consoleError).not.toHaveBeenCalled()
  })
})
