// How far the New site panel rises over the iOS keyboard (slice F5-1). iOS does not shrink the
// page when the keyboard opens; window.visualViewport does. In its own file, not in
// MapScreen.tsx: a component file exports components only (react/only-export-components).

/**
 * Pixels between the bottom of the map screen and the bottom of the visible viewport (the
 * keyboard's top), both in the page's coordinates; 0 when the keyboard is closed, never
 * negative. Untested on the device: that offsetTop + height is the keyboard's top in the
 * installed app on iOS 26, also when iOS scrolls the page to show the input.
 */
export function keyboardLift(mainBottom: number, viewportBottom: number): number {
  return Math.max(0, Math.round(mainBottom - viewportBottom))
}
