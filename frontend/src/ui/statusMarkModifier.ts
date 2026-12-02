import type { BaitSiteStatus } from '../core/baitSiteStateMachine'

// The class of each status's look (decision O4 of slice F4-0), shared by StatusMark and the
// full history's timeline dots (slice F5-2a), so the two cannot drift. Its own file: a
// component file that exports a constant object breaks React's fast refresh (oxlint's
// only-export-components). Keyed by every status: a new status does not compile until it has
// a look.
export const STATUS_MARK_MODIFIER = {
  EMPTY: 'status-mark--empty',
  ARMED: 'status-mark--armed',
  ACTIVE: 'status-mark--active',
  CAPTURED: 'status-mark--captured',
  LOST: 'status-mark--lost',
} satisfies Record<BaitSiteStatus, string>
