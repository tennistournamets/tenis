// Consolation matches: extra matches the organizer adds outside the bracket
// during the tournament, usually between players who are already out, now
// and then a match for a place (matches.stage 'consolation', optional caption
// in matches.label). They are scheduled, scored and listed like any match;
// the bracket boards, tables, champion and draw tools see the structure only.
import { isPointsFormat } from './sportConfig.js'

export const CONSOLATION_STAGE = 'consolation'
/** Mirrors matches_label_ck. */
export const CONSOLATION_LABEL_MAX = 60

export const isConsolationMatch = match => match?.stage === CONSOLATION_STAGE

/** The bracket, groups or schedule the format generated: everything but consolation matches. */
export function structureMatches(matches = []) {
  return matches.some(isConsolationMatch) ? matches.filter(m => !isConsolationMatch(m)) : matches
}

/** Consolation matches in the order they were added. */
export function consolationMatches(matches = []) {
  return matches.filter(isConsolationMatch).sort((a, b) => Number(a.match_number || 0) - Number(b.match_number || 0))
}

/** Spaces collapsed, trimmed, at most CONSOLATION_LABEL_MAX characters (as add_consolation_match stores it). */
export function normalizeConsolationLabel(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** The caption, or "Consolation match 2" without one. */
export function consolationTitle(match, t) {
  const label = normalizeConsolationLabel(match?.label)
  return label || t('consolation.matchN', { n: Number(match?.match_number) || 1 })
}

/** Named outside the block (schedule, lists, score tab): "Consolation match · For 5th place". */
export function consolationHeading(match, t) {
  const label = normalizeConsolationLabel(match?.label)
  return label ? `${t('consolation.match')} · ${label}` : t('consolation.matchN', { n: Number(match?.match_number) || 1 })
}

/**
 * The organizer may add one once the bracket (or stage) exists and until the
 * tournament is finished; the padel points formats build their own rounds.
 * Mirrors add_consolation_match.
 */
export function consolationAvailable({ format, status, matches = [] } = {}) {
  if (!format || isPointsFormat(format) || status === 'completed') return false
  return matches.some(m => !isConsolationMatch(m))
}

/** A match that has not started: no score, no sets, no live scoring under way. Mirrors delete_consolation_match. */
export function consolationDeletable(match, { sets = [], live = null } = {}) {
  if (!isConsolationMatch(match)) return false
  if (match.status === 'finished' || match.winner_entry_id) return false
  if ([match.side_a_score, match.side_b_score, match.side_a_pens, match.side_b_pens].some(v => v != null)) return false
  if (sets.length) return false
  return live?.status !== 'active'
}

/**
 * Entries already out of the structure: the loser of a finished knockout match
 * with no losers-bracket route (single elimination, the losers bracket and
 * the grand final of a double elimination, a group playoff), and after a
 * group stage everybody the playoff left out. All-play-all formats knock
 * nobody out.
 */
export function eliminatedEntryIds(format, matches = []) {
  const out = new Set()
  if (!format || format === 'round_robin' || isPointsFormat(format)) return out
  const bracket = structureMatches(matches)
  for (const m of bracket) {
    if (m.stage === 'group' || m.status !== 'finished' || !m.winner_entry_id) continue
    if (!m.side_a_entry_id || !m.side_b_entry_id || m.loser_next_match_id) continue
    out.add(m.winner_entry_id === m.side_a_entry_id ? m.side_b_entry_id : m.side_a_entry_id)
  }
  if (format === 'groups_playoff') {
    const playoff = bracket.filter(m => m.stage === 'winners')
    if (playoff.length) {
      const inPlayoff = new Set(playoff.flatMap(m => [m.side_a_entry_id, m.side_b_entry_id]).filter(Boolean))
      for (const m of bracket) {
        if (m.stage !== 'group') continue
        for (const id of [m.side_a_entry_id, m.side_b_entry_id]) if (id && !inPlayoff.has(id)) out.add(id)
      }
    }
  }
  return out
}

/**
 * Options of the add dialog: the players already out first (marked), then the
 * rest of the approved field, each part by name.
 */
export function consolationCandidates({ format, matches = [], entries = [], label = entry => entry?.display_name || '' } = {}) {
  const out = eliminatedEntryIds(format, matches)
  const byName = (a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }) || String(a.id).localeCompare(String(b.id))
  const approved = entries.filter(e => e.status === 'approved')
  return {
    eliminated: approved.filter(e => out.has(e.id)).sort(byName),
    others: approved.filter(e => !out.has(e.id)).sort(byName),
  }
}
