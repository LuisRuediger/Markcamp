import type { Ref } from 'react'
import { ptBR } from '../i18n/pt-BR'

// The compass button: a rose with N, S, O and L, the L in honey (bait entrances face sunrise).
// The rose is a fixed, north-up legend of the map with east marked (decision W12 of slice
// F4-5b, which replaced the turning rose of W8). The button turns the heading cone on and off;
// to find sunrise, the user turns until the cone points towards the L. Why a fixed rose: one
// frame of reference on screen. The map is north-up (ADR 0007 decision 10), so a rose turning
// with the phone next to a cone turning on the map showed two frames at once.

export interface CompassButtonProps {
  on: boolean
  /** On in landscape: the rose fades. */
  landscape: boolean
  onToggle: () => void
  buttonRef?: Ref<HTMLButtonElement>
}

function CompassButton({ on, landscape, onToggle, buttonRef }: CompassButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={on && landscape ? 'map-compass map-compass--landscape' : 'map-compass'}
      aria-pressed={on}
      aria-label={ptBR.map.compass}
      onClick={onToggle}
    >
      <svg viewBox="0 0 36 36" width="40" height="40" aria-hidden="true">
        <g>
          <text className="map-compass__north" x="18" y="8.2" fontSize="7.5" fontWeight="700" textAnchor="middle">
            N
          </text>
          <polygon className="map-compass__north" points="18,10 21.2,18 14.8,18" />
          <polygon className="map-compass__south" points="18,26 14.8,18 21.2,18" />
          <text className="map-compass__side" x="18" y="33.6" fontSize="6.5" fontWeight="600" textAnchor="middle">
            S
          </text>
          <text className="map-compass__side" x="4.6" y="20.3" fontSize="6.5" fontWeight="600" textAnchor="middle">
            O
          </text>
          <circle cx="31" cy="18" r="4.7" fill="var(--color-honey)" />
          <text x="31" y="20.4" fontSize="6.5" fontWeight="700" textAnchor="middle" fill="var(--color-on-honey)">
            L
          </text>
        </g>
      </svg>
    </button>
  )
}

export default CompassButton
