// Seed numbers shown next to names on the bracket cards and in the public
// participants list. The number is the place in the organizer's seeding (what
// the draw reads: seed_order, then entry time), shown only for entries that
// were seeded (seed_order set).
//
// A knockout bracket shows numbers by its draw mode: a strict draw ('manual',
// knockout_seeded_slots) shows every seed; a tennis draw ('seeded',
// knockout_tennis_slots) only the top seeds on their fixed lines, as on tennis
// draw sheets; a random draw none. The mode is the one generate_bracket kept
// in format_config.draw_mode. Tournaments drawn before it was kept have none:
// their mode is read back from the first round (detectDrawMode), which can
// take a small random draw for a seeded one. Before the draw the organizer's
// seeding is all there is, so every seed is shown there. Group playoff shows
// the playoff seeds once its playoff exists: the "No. N" of the "Start
// playoff" dialog, by group place and results (groupPlayoffSeeds), not the
// registration seeding. A round robin, the group stage and the padel points
// formats have no seeded lines: no numbers, consolation cards included.
import { drawSize, tennisSeedCount } from './drawSeeding.js'

// Stage whose first round holds the drawn lines, by knockout format.
const DRAWN_STAGE = { single_elimination: 'main', double_elimination: 'winners' }
// Formats where the seeding shapes the bracket; group playoff only once its playoff exists.
const SEEDED_FORMATS = new Set(['single_elimination', 'double_elimination', 'groups_playoff'])
const PLAYOFF_STAGE = { groups_playoff: 'winners' }

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** Approved entries in the draw's seeding order: seed_order, then entry time and id. */
export function seedingOrder(entries = []) {
  return entries
    .filter((e) => e?.status === 'approved')
    .sort((a, b) => (a.seed_order ?? Infinity) - (b.seed_order ?? Infinity)
      || compareText(a.created_at ?? '', b.created_at ?? '')
      || compareText(String(a.id), String(b.id)))
}

/** Standard seeded order of a draw: slot i (0-based) holds seed positions[i] ([1, 8, 4, 5, 2, 7, 3, 6] for eight). */
export function seedPositions(size) {
  let positions = [1]
  for (let current = 1; current < size; current *= 2) {
    positions = positions.flatMap((seed) => [seed, 2 * current + 1 - seed])
  }
  return positions
}

/** Slot (0-based) of each line in a tennis draw: the bottom half is mirrored (seed 2 on the last line). */
function tennisSlotsByLine(size) {
  const lines = seedPositions(size)
  const half = size / 2
  const slots = new Map()
  for (let k = 1; k <= size; k += 1) slots.set(size < 2 || k <= half ? lines[k - 1] : lines[size + half - k], k - 1)
  return slots
}

/** Lines a tennis seed can be drawn onto: 1 and 2 fixed, then 3-4, 5-8, 9-16, 17-32 by lot. */
function tennisLinesOfSeed(seed) {
  if (seed <= 2) return [seed]
  let start = 3
  while (seed > 2 * start - 2) start = 2 * start - 1
  return Array.from({ length: start - 1 }, (_, i) => start + i)
}

/** First-round slot (0-based) of every entrant of `stage` and the number of lines, from the match numbers. */
function firstRound(matches, stage) {
  const staged = matches.filter((m) => m.stage === stage)
  const slots = new Map()
  let lines = 0
  if (!staged.length) return { slots, lines }
  const round = Math.min(...staged.map((m) => m.round_number))
  for (const m of staged) {
    if (m.round_number !== round) continue
    lines = Math.max(lines, m.match_number * 2)
    if (m.side_a_entry_id) slots.set(m.side_a_entry_id, (m.match_number - 1) * 2)
    if (m.side_b_entry_id) slots.set(m.side_b_entry_id, (m.match_number - 1) * 2 + 1)
  }
  return { slots, lines }
}

/**
 * 'manual', 'seeded' or 'auto-random': how the first round was drawn.
 * `seeds` maps entry id → seed number, `slots` entry id → first-round slot.
 * A strict draw is still recognised after a few players were swapped by hand,
 * as long as seeds 1 and 2 stayed on their lines.
 */
export function detectDrawMode(seeds, slots, size, fieldSize) {
  const placed = [...seeds].filter(([id]) => slots.has(id))
  if (placed.length < 2) return 'auto-random'
  const strictSlot = new Map(seedPositions(size).map((seed, slot) => [seed, slot]))
  const onStrictLine = ([id, seed]) => strictSlot.get(seed) === slots.get(id)
  const strictHits = placed.filter(onStrictLine).length
  const topStrict = placed.filter(([, seed]) => seed <= 2).every(onStrictLine)
  if (topStrict && strictHits >= Math.max(2, Math.ceil(placed.length * 0.75))) return 'manual'
  const seedCount = Math.min(tennisSeedCount(size), fieldSize)
  const slotOfLine = tennisSlotsByLine(size)
  const top = placed.filter(([, seed]) => seed <= seedCount)
  const onSeedLines = top.every(([id, seed]) => tennisLinesOfSeed(seed).some((line) => slotOfLine.get(line) === slots.get(id)))
  return top.length >= 2 && onSeedLines ? 'seeded' : 'auto-random'
}

export const DRAW_MODES = ['auto-random', 'manual', 'seeded']

/** The draw mode generate_bracket kept in format_config.draw_mode, or null (drawn before it was kept). */
export function storedDrawMode(formatConfig) {
  const mode = formatConfig?.draw_mode
  return DRAW_MODES.includes(mode) ? mode : null
}

// x / played as an exact fraction [x, played]; nothing played counts as 0.
const perMatch = (value, played) => (played > 0 ? [Number(value) || 0, played] : [0, 1])
const compareFractions = ([a, b], [c, d]) => a * d - c * b

/** Game difference (side A minus side B) of one match, from its sets: a deciding match tie-break counts as one game. */
function matchGames(matchSets) {
  let a = 0
  let b = 0
  for (const set of matchSets) {
    if (set.score_kind === 'match_tiebreak') {
      const ta = Number(set.side_a_tiebreak) || 0
      const tb = Number(set.side_b_tiebreak) || 0
      if (ta > tb) a += 1
      if (tb > ta) b += 1
    } else {
      a += Number(set.side_a_games) || 0
      b += Number(set.side_b_games) || 0
    }
  }
  return a - b
}

/**
 * Map entry id → playoff seed of every group playoff qualifier, numbered as
 * group_playoff_seeding does (the "No. N" of the "Start playoff" dialog): the
 * first `advance` of each group, by group place, then points, score
 * difference, game difference and score for, each per match played, then
 * group order. Game differences come from the finished group matches' sets.
 */
export function groupPlayoffSeeds({ groups = [], groupStandings = {}, matches = [], sets = [], advance = 2 } = {}) {
  const setsByMatch = new Map()
  for (const set of sets) {
    if (!setsByMatch.has(set.match_id)) setsByMatch.set(set.match_id, [])
    setsByMatch.get(set.match_id).push(set)
  }
  const gamesDiff = new Map()
  for (const m of matches) {
    if (m.stage !== 'group' || m.status !== 'finished' || !m.group_id || !m.side_a_entry_id || !m.side_b_entry_id) continue
    const diff = matchGames(setsByMatch.get(m.id) || [])
    gamesDiff.set(m.side_a_entry_id, (gamesDiff.get(m.side_a_entry_id) || 0) + diff)
    gamesDiff.set(m.side_b_entry_id, (gamesDiff.get(m.side_b_entry_id) || 0) - diff)
  }
  const qualifiers = []
  for (const group of groups) {
    for (const row of groupStandings?.[group.id] || []) {
      if (!(row.rank <= advance)) continue
      const played = Number(row.played) || 0
      qualifiers.push({
        id: row.entry_id,
        rank: row.rank,
        groupIndex: group.group_index ?? 0,
        keys: [row.points, row.diff, gamesDiff.get(row.entry_id) || 0, row.score_for].map((value) => perMatch(value, played)),
      })
    }
  }
  qualifiers.sort((a, b) => a.rank - b.rank
    || a.keys.reduce((found, key, i) => found || compareFractions(b.keys[i], key), 0)
    || a.groupIndex - b.groupIndex)
  return new Map(qualifiers.map((q, index) => [q.id, index + 1]))
}

/** Players allowed through to the playoff (format_config.advance_per_group, 2 when unset). */
export function advancePerGroup(formatConfig) {
  const advance = Number.parseInt(formatConfig?.advance_per_group, 10)
  return Number.isFinite(advance) ? advance : 2
}

/**
 * Approved entries for the participants list: the numbered ones by their
 * number, then the rest in the seeding order.
 */
export function participantsBySeed(entries = [], numbers = new Map()) {
  const order = seedingOrder(entries)
  const numbered = order.filter((e) => numbers.has(e.id)).sort((a, b) => numbers.get(a.id) - numbers.get(b.id))
  return [...numbered, ...order.filter((e) => !numbers.has(e.id))]
}

/**
 * Map entry id → seed number to show (empty: show none). `drawMode` is the
 * stored mode (storedDrawMode); without it the mode is read from the bracket.
 * A group playoff numbers its qualifiers from `groups`, `groupStandings`
 * (group id → standings rows), `sets` and `advance` (groupPlayoffSeeds).
 */
export function visibleSeedNumbers({
  format, entries = [], matches = [], drawMode = null,
  groups = [], groupStandings = {}, sets = [], advance = 2,
} = {}) {
  if (!SEEDED_FORMATS.has(format)) return new Map()
  if (PLAYOFF_STAGE[format]) {
    const stage = PLAYOFF_STAGE[format]
    if (!matches.some((m) => m.stage === stage)) return new Map()
    const inPlayoff = new Set(matches.filter((m) => m.stage === stage).flatMap((m) => [m.side_a_entry_id, m.side_b_entry_id]))
    const seeds = groupPlayoffSeeds({ groups, groupStandings, matches, sets, advance })
    return new Map([...seeds].filter(([id]) => inPlayoff.has(id)))
  }
  const order = seedingOrder(entries)
  const seeds = new Map()
  order.forEach((entry, index) => { if (entry.seed_order != null) seeds.set(entry.id, index + 1) })
  const stage = DRAWN_STAGE[format]
  if (!seeds.size || !stage) return seeds
  const { slots, lines } = firstRound(matches, stage)
  if (!slots.size) return seeds
  const size = Math.max(drawSize(order.length), lines)
  const mode = DRAW_MODES.includes(drawMode) ? drawMode : detectDrawMode(seeds, slots, size, order.length)
  if (mode === 'manual') return seeds
  if (mode === 'seeded') {
    const seedCount = Math.min(tennisSeedCount(size), order.length)
    return new Map([...seeds].filter(([, seed]) => seed <= seedCount))
  }
  return new Map()
}
