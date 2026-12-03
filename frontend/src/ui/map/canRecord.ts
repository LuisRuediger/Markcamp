import type { BaitSiteView, ProjectListEntry } from '../../core/localMerge'

/**
 * Whether the site panel offers recording on this site (L3/J5): no rejection on the project, none
 * on the site (decision E2 of slice F2c: anything recorded now would only pile up behind it), and
 * a valid history (recordableEventTypes is empty otherwise). When true, recordableEventTypes is
 * never empty: every status of a valid history allows at least one type.
 * The compact's type buttons, the form's closing on its own (DD1 of slice F5-2b) and the map
 * screen's count of the form as open all follow this one function.
 */
export function canRecord(site: BaitSiteView, project: ProjectListEntry): boolean {
  return project.rejection === null && site.rejection === null && site.replay.valid
}
