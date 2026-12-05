// The icons more than one screen draws (slice F5-3b): before, SiteRow took the chevron from the
// stack panel, which imports SiteRow, and the logo lived in the map. All decorative
// (aria-hidden): the button or the text beside each one has the name.

/** The design's logo: a honey hexagon with a location pin. "MarkCamp" is next to it. */
export function Logo() {
  return (
    <svg className="app-header__logo" viewBox="0 0 36 36" width="38" height="38" aria-hidden="true">
      <polygon points="18,1 32.7,9.5 32.7,26.5 18,35 3.3,26.5 3.3,9.5" fill="var(--color-honey)" />
      <path
        d="M18 8.5a6.5 6.5 0 0 0-6.5 6.5c0 4.8 6.5 11.5 6.5 11.5s6.5-6.7 6.5-11.5A6.5 6.5 0 0 0 18 8.5z"
        fill="var(--color-text)"
      />
      <circle cx="18" cy="15" r="2.4" fill="var(--color-honey)" />
    </svg>
  )
}

/** The X of the panels: the stack panel's, the site panel's (slice F4-7), the Lista's filter (slice F5-3b). */
export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

/** A row's chevron: SiteRow's and the site panel's (slice F4-7). */
export function Chevron() {
  return (
    <svg className="stack-panel__chevron" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  )
}

/** The Lista's filter button (slice F5-3b). currentColor: white on the button's active look. */
export function FunnelIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5h16l-6 7.5V19l-4-2v-4.5L4 5z" />
    </svg>
  )
}
