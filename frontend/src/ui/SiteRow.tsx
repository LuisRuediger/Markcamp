import type { BaitSiteView } from '../core/localMerge'
import { Chevron } from './map/StackPanel'
import { siteSummary } from './siteText'
import StatusMark from './StatusMark'

// A bait site's row, one drawing for the stack panel and the Lista (decision HH1 of slice
// F5-3a): the whole row is the button, with the status mark, the name, the summary and the
// chevron. Only the button: the caller's li may hold more beside it (the Lista's rejection
// box), since a button inside a button is invalid HTML.

interface SiteRowProps {
  site: BaitSiteView
  onOpen: () => void
}

function SiteRow({ site, onOpen }: SiteRowProps) {
  // The accessible name is the visible text: the name, then the summary.
  return (
    <button type="button" className="site-row" onClick={onOpen}>
      <StatusMark replay={site.replay} />
      <span className="site-row__text">
        <span className="site-row__name">{site.name}</span>{' '}
        <span className="site-row__summary">{siteSummary(site)}</span>
      </span>
      <Chevron />
    </button>
  )
}

export default SiteRow
