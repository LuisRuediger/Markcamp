import { useSyncExternalStore } from 'react'
import type { ProjectView } from '../core/localMerge'
import type { LocalSession } from '../core/localSession'
import type { Observable } from '../core/localStore'
import { ptBR } from './i18n/pt-BR'
import RejectionActions from './RejectionActions'
import SiteRow from './SiteRow'
import { rejectionText } from './siteText'

// One project's bait sites (decision K3 of slice F3-2), the "Lista" of the bottom bar. Reads
// only the project's merged view; its only writes are local.retry and local.discard. No sync
// bar: syncing is automatic, and what is still waiting to be sent shows only in Ajustes
// (decision AA11 of slice F5-2a). No "Voltar" and no "Novo ponto": the bottom bar has Projetos
// and the + (decision R7 of slice F4-1). Tapping a site opens the map with its panel open
// (decision AA5 of slice F5-2a). A row is the stack panel's row (SiteRow, decision HH1 of slice
// F5-3a); a site's rejection is the site panel's box under it, without the panel's hint, which
// speaks of recording (HH3). The top of the page is provisional: slice F5-3b gives it a header.

interface ProjectScreenProps {
  /** From the local session's per-project cache: the same object while the session lasts. */
  view: Observable<ProjectView>
  local: Pick<LocalSession, 'retry' | 'discard'>
  /** A site's row: the map, with that site's panel open. */
  onOpenSite: (baitSiteId: string) => void
}

function ProjectScreen({ view, local, onOpenSite }: ProjectScreenProps) {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)

  function renderBody() {
    switch (snapshot.status) {
      case 'loading':
        return <p>{ptBR.sites.loading}</p>
      case 'ready': {
        const { project, baitSites } = snapshot.value
        if (project === null) return <h1 className="page__title">{ptBR.sites.projectNotFound}</h1>
        return (
          <>
            <h1 className="page__title">{project.name}</h1>
            {/* Everything of a rejected project is blocked behind it (decision E2 of slice F2c),
                so the bar's + is disabled; this says why, before the list, so it is on the
                screen however many sites there are (HH4). */}
            {project.rejection !== null && (
              <div className="alert-box project-rejected">
                <p>{ptBR.sites.projectRejected}</p>
              </div>
            )}
            {baitSites.length === 0 ? (
              <p>{ptBR.sites.empty}</p>
            ) : (
              // In the view's order (id = creation order): never sorted here.
              <ul className="card site-list">
                {baitSites.map((site) => (
                  // The rejection box is a sibling of the row's button, not inside it.
                  <li key={site.id}>
                    <SiteRow site={site} onOpen={() => onOpenSite(site.id)} />
                    {site.rejection !== null && (
                      <div className="alert-box alert-box--actions site-list__rejection">
                        <RejectionActions
                          key={site.rejection.seq}
                          text={rejectionText(site.rejection)}
                          seq={site.rejection.seq}
                          local={local}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )
      }
    }
  }

  return <main className="page">{renderBody()}</main>
}

export default ProjectScreen
