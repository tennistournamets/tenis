// The draw mode an organizer picked for a tournament, remembered on this
// device so a reload does not silently switch a manual draw back to random.
// Without a choice here the select shows the mode the bracket was drawn with
// (format_config.draw_mode, kept by generate_bracket), so another device or a
// co-organizer sees the real one; only an actual pick is remembered.
// Storage can be missing or throw (private mode, blocked site data).
import { storedDrawMode } from './seedNumbers.js'

const MODES = new Set(['auto-random', 'manual', 'seeded'])
const DEFAULT_MODE = 'auto-random'
const key = tournamentId => `champ_draw_mode:${tournamentId}`
const defaultStorage = () => (typeof localStorage === 'undefined' ? null : localStorage)

/** The mode picked for this tournament on this device, or null. */
export function localDrawMode(tournamentId, storage = defaultStorage()) {
  try {
    const mode = storage?.getItem(key(tournamentId))
    return MODES.has(mode) ? mode : null
  } catch {
    return null
  }
}

export function readDrawMode(tournamentId, storage = defaultStorage()) {
  return localDrawMode(tournamentId, storage) ?? DEFAULT_MODE
}

/** What the select shows: the choice on this device, else the mode of the last draw, else random. */
export function effectiveDrawMode(localChoice, formatConfig) {
  return (MODES.has(localChoice) ? localChoice : null) ?? storedDrawMode(formatConfig) ?? DEFAULT_MODE
}

export function writeDrawMode(tournamentId, mode, storage = defaultStorage()) {
  if (!MODES.has(mode)) return
  try { storage?.setItem(key(tournamentId), mode) } catch { /* not remembered */ }
}
