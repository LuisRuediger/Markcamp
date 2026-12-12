import { useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { BaitSiteView, ProjectListEntry, ProjectView } from '../core/localMerge'
import type { LocalSession } from '../core/localSession'
import type { LocalSpecies, Observable } from '../core/localStore'
import { projectStats, type ProjectStats } from '../core/projectStats'
import { ptBR } from './i18n/pt-BR'
import { CloseIcon, FunnelIcon } from './icons'
import { prefersMotion } from './motion'
import ProjectHeader from './ProjectHeader'
import RejectionActions from './RejectionActions'
import SiteRow from './SiteRow'
import { rejectionText } from './siteText'
import { speciesTally } from './speciesTally'
import StatusFilterPanel, { type StatusFilter } from './StatusFilterPanel'
import { STATUS_MARK_MODIFIER } from './statusMarkModifier'
import { useScrolledUnder } from './useScrolledUnder'

// One project's bait sites (decision K3 of slice F3-2), the "Lista" of the bottom bar, and the
// screen to post on Instagram (slice F5-3b; the map is never posted: it shows where each bait
// is). Reads only the project's merged view; its only writes are local.retry and local.discard.
// No sync bar: syncing is automatic, and what is still waiting to be sent shows only in Ajustes
// (decision AA11 of slice F5-2a). No "Voltar" and no "Novo ponto": the bottom bar has Projetos
// and the + (decision R7 of slice F4-1). Tapping a site opens the map with its panel open
// (decision AA5 of slice F5-2a). A row is the stack panel's row (SiteRow, decision HH1 of slice
// F5-3a); a site's rejection is the site panel's box under it, without the panel's hint, which
// speaks of recording (HH3).
//
// The top stays fixed while the list scrolls under it (II10): the map's header card (II1), the
// filter button where the map has the compass (II11), and the project's numbers, always of every
// site, whatever the filter (II9). The filter lives only here, in memory: it is back to "Todas"
// whenever the Lista is opened again (II6).
//
// Motion (slice F5-3c), none for whoever asked the system for less: the list goes behind the
// numbers card, which takes a shadow while it does (JJ1-e, JJ6); the filter panel slides up and
// back down, and a chosen filter is applied once it is gone (JJ2); then the rows come in one
// after the other (JJ3), never when the Lista opens: the post's screenshot must not catch a
// half-faded row.

interface ProjectScreenProps {
  /** From the local session's per-project cache: the same object while the session lasts. */
  view: Observable<ProjectView>
  local: Pick<LocalSession, 'retry' | 'discard'>
  /** A site's row: the map, with that site's panel open. */
  onOpenSite: (baitSiteId: string) => void
}

/** The cascade's last step (JJ3): the rows after the ninth come in with it. */
const MAX_CASCADE_STEP = 8

/** The project's numbers card: in the field, captures so far, captures by species. */
function StatsCard({ stats, species }: { stats: ProjectStats; species: readonly LocalSpecies[] }) {
  const tally = speciesTally(stats.capturesBySpecies, species)
  const parts = tally.named.map(({ commonName, count }) => `${commonName} ${count}`)
  return (
    <section className="card project-stats" aria-label={ptBR.sites.statsLabel}>
      <dl className="project-stats__numbers">
        <div className="project-stats__number">
          <dt>{ptBR.sites.installed(stats.installed)}</dt>
          <dd>{stats.installed}</dd>
        </div>
        <div className="project-stats__number">
          <dt>{ptBR.sites.captures(stats.captures)}</dt>
          <dd>{stats.captures}</dd>
        </div>
      </dl>
      {(parts.length > 0 || tally.withoutSpecies > 0) && (
        <p className="project-stats__species">
          {parts.join(' · ')}
          {parts.length > 0 && tally.withoutSpecies > 0 && ' · '}
          {tally.withoutSpecies > 0 && <span className="project-stats__no-species">{ptBR.sites.withoutSpecies(tally.withoutSpecies)}</span>}
        </p>
      )}
    </section>
  )
}

function isShown(site: BaitSiteView, filter: StatusFilter): boolean {
  // An invalid history has no status: only "Todas" shows it (II6).
  return filter === 'ALL' || (site.replay.valid && site.replay.status === filter)
}

interface ProjectListProps {
  project: ProjectListEntry
  baitSites: readonly BaitSiteView[]
  species: readonly LocalSpecies[]
  local: Pick<LocalSession, 'retry' | 'discard'>
  onOpenSite: (baitSiteId: string) => void
}

function ProjectList({ project, baitSites, species, local, onOpenSite }: ProjectListProps) {
  const [filter, setFilter] = useState<StatusFilter>('ALL')
  const [filterOpen, setFilterOpen] = useState(false)
  // The panel is sliding out (JJ2); the filter chosen in it waits here until it is gone.
  const [closing, setClosing] = useState(false)
  const pendingFilter = useRef<StatusFilter | null>(null)
  // The filter has changed at least once in this list's life: the rows cascade in from then on
  // (JJ3), never on the first render.
  const [filterChanged, setFilterChanged] = useState(false)
  const filterButton = useRef<HTMLButtonElement>(null)
  // At the document's top: out of the viewport once the list goes behind the numbers (JJ6).
  const sentinel = useRef<HTMLDivElement>(null)
  const scrolledUnder = useScrolledUnder(sentinel)

  // Always every site of the project, never the filtered ones (II9).
  const stats = projectStats(baitSites)
  // In the view's order (id = creation order): filtered, never sorted here.
  const shown = baitSites.filter((site) => isShown(site, filter))

  function focusFilterButton() {
    filterButton.current?.focus({ preventScroll: true })
  }

  // Choosing the selected one again changes nothing, so no cascade.
  function applyFilter(next: StatusFilter) {
    if (next === filter) return
    setFilter(next)
    setFilterChanged(true)
  }

  // Every way out of the panel (with a choice, or none) gives the focus back to the button that
  // opened it. With motion, the panel slides out first and finishPanelClose does the rest; a
  // second way out during the slide (another tap on the backdrop, Escape, an option) does nothing.
  function closeFilter(next?: StatusFilter) {
    if (closing) return
    if (!prefersMotion()) {
      if (next !== undefined) applyFilter(next)
      setFilterOpen(false)
      focusFilterButton()
      return
    }
    pendingFilter.current = next ?? null
    setClosing(true)
  }

  // The panel has slid out: the list changes now, not under it.
  function finishPanelClose() {
    const next = pendingFilter.current
    pendingFilter.current = null
    if (next !== null) applyFilter(next)
    setClosing(false)
    setFilterOpen(false)
    focusFilterButton()
  }

  // The line and its button go away with the filter: the focus goes to the filter button.
  function clearFilter() {
    applyFilter('ALL')
    focusFilterButton()
  }

  function renderList() {
    if (baitSites.length === 0) return <p>{ptBR.sites.empty}</p>
    // The chosen status has no site left (a sync changed them): the filter stays, said so.
    if (shown.length === 0) return <p>{ptBR.sites.filterEmpty}</p>
    // Keyed by the filter: a new list per filter, so the cascade runs again (JJ3). It also
    // remounts the rows: a "Descartar" confirmation left open in one closes on a filter change.
    return (
      <ul key={`list-${filter}`} className={filterChanged ? 'card site-list site-list--enter' : 'card site-list'}>
        {shown.map((site, index) => (
          // The rejection box is a sibling of the row's button, not inside it.
          <li key={site.id} style={{ '--i': Math.min(index, MAX_CASCADE_STEP) } as CSSProperties}>
            <SiteRow site={site} onOpen={() => onOpenSite(site.id)} />
            {site.rejection !== null && (
              <div className="alert-box alert-box--actions site-list__rejection">
                <RejectionActions key={site.rejection.seq} text={rejectionText(site.rejection)} seq={site.rejection.seq} local={local} />
              </div>
            )}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <>
      <div ref={sentinel} className="project-top__sentinel" aria-hidden="true" />
      <div className={scrolledUnder ? 'project-top project-top--under' : 'project-top'}>
        <div className="project-top__row">
          <header className="app-header project-top__header">
            <ProjectHeader projectName={project.name} siteCount={baitSites.length} />
          </header>
          {/* Always there, with no site too: its panel then has only "Todas 0". */}
          <button
            ref={filterButton}
            type="button"
            className={filter === 'ALL' ? 'filter-button' : 'filter-button filter-button--active'}
            aria-label={filter === 'ALL' ? ptBR.sites.filter : ptBR.sites.filterActive(ptBR.sites.statusPlural[filter])}
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen(true)}
          >
            <FunnelIcon />
            {/* Keyed by the filter, like the line: it pops in again when one status replaces another (JJ4). */}
            {filter !== 'ALL' && <span key={filter} className={`filter-button__dot ${STATUS_MARK_MODIFIER[filter]}`} aria-hidden="true" />}
          </button>
        </div>
        <StatsCard stats={stats} species={species} />
      </div>
      {/* Everything of a rejected project is blocked behind it (decision E2 of slice F2c), so
          the bar's + is disabled; this says why, before the list, so it is on the screen however
          many sites there are (HH4). */}
      {project.rejection !== null && (
        <div className="alert-box project-rejected">
          <p>{ptBR.sites.projectRejected}</p>
        </div>
      )}
      {filter !== 'ALL' && (
        // Keyed by the filter (JJ4): it drops in again when one status replaces another. Its key
        // is not the list's: both are children of the same fragment.
        <div key={`line-${filter}`} className="list-filter">
          <h2 className="list-filter__title">
            <span className={`status-mark ${STATUS_MARK_MODIFIER[filter]}`} aria-hidden="true" />
            {ptBR.sites.statusPlural[filter]} · {shown.length}
          </h2>
          <button type="button" className="list-filter__clear" aria-label={ptBR.sites.clearFilterLabel} onClick={clearFilter}>
            <CloseIcon />
            {ptBR.sites.clearFilter}
          </button>
        </div>
      )}
      {renderList()}
      {filterOpen && (
        <StatusFilterPanel
          total={baitSites.length}
          byStatus={stats.byStatus}
          selected={filter}
          onChoose={closeFilter}
          onClose={() => closeFilter()}
          closing={closing}
          onClosed={finishPanelClose}
        />
      )}
    </>
  )
}

function ProjectScreen({ view, local, onOpenSite }: ProjectScreenProps) {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)

  switch (snapshot.status) {
    case 'loading':
      return (
        <main className="page">
          <p>{ptBR.sites.loading}</p>
        </main>
      )
    case 'ready': {
      const { project, baitSites, species } = snapshot.value
      if (project === null) {
        return (
          <main className="page">
            <h1 className="page__title">{ptBR.sites.projectNotFound}</h1>
          </main>
        )
      }
      return (
        <main className="page page--fixed-top">
          {/* Keyed by the project: another project starts at "Todas". */}
          <ProjectList key={project.id} project={project} baitSites={baitSites} species={species} local={local} onOpenSite={onOpenSite} />
        </main>
      )
    }
  }
}

export default ProjectScreen
