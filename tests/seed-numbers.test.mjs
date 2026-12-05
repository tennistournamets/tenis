import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRAW_MODES, advancePerGroup, detectDrawMode, groupPlayoffSeeds, participantsBySeed, seedPositions, seedingOrder, storedDrawMode, visibleSeedNumbers } from '../src/lib/seedNumbers.js'

// Approved entries e1…eN seeded 1…N (unseeded ones get seed_order null).
const field = (n, { unseeded = [] } = {}) => Array.from({ length: n }, (_, i) => ({
  id: `e${i + 1}`,
  status: 'approved',
  seed_order: unseeded.includes(i + 1) ? null : i + 1,
  created_at: `2026-12-01T10:${String(i).padStart(2, '0')}:00Z`,
}))

// First-round matches of `stage` from a slot list of seed numbers (null = BYE).
const firstRound = (seedsBySlot, stage = 'main') => {
  const out = []
  for (let i = 0; i < seedsBySlot.length; i += 2) {
    out.push({
      stage,
      round_number: 1,
      match_number: i / 2 + 1,
      side_a_entry_id: seedsBySlot[i] ? `e${seedsBySlot[i]}` : null,
      side_b_entry_id: seedsBySlot[i + 1] ? `e${seedsBySlot[i + 1]}` : null,
    })
  }
  return out
}

const shown = map => [...map.values()].sort((a, b) => a - b)

// Eight lines, three ways: the strict layout (seedPositions), a tennis draw
// (1 on the first line, 2 on the last, the rest off the strict lines) and a
// random draw that matches neither.
const STRICT_8 = seedPositions(8)
const TENNIS_8 = [1, 6, 5, 3, 7, 4, 8, 2]
const RANDOM_8 = [3, 1, 6, 8, 2, 5, 7, 4]

test('storedDrawMode accepts the three draw modes and nothing else', () => {
  assert.deepEqual(DRAW_MODES, ['auto-random', 'manual', 'seeded'])
  for (const mode of DRAW_MODES) assert.equal(storedDrawMode({ draw_mode: mode }), mode)
  for (const config of [null, undefined, {}, { draw_mode: 'bogus' }, { draw_mode: 2 }]) assert.equal(storedDrawMode(config), null)
})

test('the strict layout is seed 1 v 8, 4 v 5, 2 v 7, 3 v 6', () => {
  assert.deepEqual(STRICT_8, [1, 8, 4, 5, 2, 7, 3, 6])
})

test('a stored mode decides, whatever the first round looks like', () => {
  const entries = field(8)
  for (const layout of [STRICT_8, TENNIS_8, RANDOM_8]) {
    const matches = firstRound(layout)
    const of = drawMode => shown(visibleSeedNumbers({ format: 'single_elimination', entries, matches, drawMode }))
    assert.deepEqual(of('manual'), [1, 2, 3, 4, 5, 6, 7, 8], 'strict draw: every seed')
    assert.deepEqual(of('seeded'), [1, 2], 'tennis draw of 8 lines: two seeds')
    assert.deepEqual(of('auto-random'), [], 'random draw: no numbers')
  }
})

test('a random draw that happens to look seeded stays without numbers when the mode is stored', () => {
  // Four players drawn by lot: 1 on the first line and 2 on the last is what a
  // tennis draw does, so the first round alone reads as seeded.
  const entries = field(4)
  const matches = firstRound([1, 3, 4, 2])
  assert.deepEqual(shown(visibleSeedNumbers({ format: 'single_elimination', entries, matches })), [1, 2], 'fallback guess')
  assert.deepEqual(shown(visibleSeedNumbers({ format: 'single_elimination', entries, matches, drawMode: 'auto-random' })), [])
})

test('without a stored mode (drawn before it was kept) the first round is read back', () => {
  const entries = field(8)
  const of = (layout, extra = {}) => shown(visibleSeedNumbers({ format: 'single_elimination', entries, matches: firstRound(layout), ...extra }))
  assert.deepEqual(of(STRICT_8), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(of(TENNIS_8), [1, 2])
  assert.deepEqual(of(RANDOM_8), [])
  // An unknown stored value falls back to the guess as well.
  assert.deepEqual(of(STRICT_8, { drawMode: 'bogus' }), [1, 2, 3, 4, 5, 6, 7, 8])
})

test('detectDrawMode: a strict draw survives a hand swap that keeps seeds 1 and 2', () => {
  const seeds = new Map(Array.from({ length: 8 }, (_, i) => [`e${i + 1}`, i + 1]))
  const slotsOf = layout => new Map(layout.map((seed, slot) => [`e${seed}`, slot]))
  const swapped = [...STRICT_8]
  ;[swapped[1], swapped[3]] = [swapped[3], swapped[1]] // 8 and 5 trade places
  assert.equal(detectDrawMode(seeds, slotsOf(STRICT_8), 8, 8), 'manual')
  assert.equal(detectDrawMode(seeds, slotsOf(swapped), 8, 8), 'manual')
  assert.equal(detectDrawMode(seeds, slotsOf(TENNIS_8), 8, 8), 'seeded')
  assert.equal(detectDrawMode(seeds, slotsOf(RANDOM_8), 8, 8), 'auto-random')
})

test('double elimination reads the upper bracket; BYEs and unseeded entries get no number', () => {
  // Six players in eight lines, strict seeding: seeds 1 and 2 get the BYEs.
  const entries = field(6, { unseeded: [6] })
  const layout = STRICT_8.map(seed => (seed > 6 ? null : seed))
  const matches = [...firstRound(layout, 'winners'), { stage: 'losers', round_number: 1, match_number: 1, side_a_entry_id: null, side_b_entry_id: null }]
  const numbers = visibleSeedNumbers({ format: 'double_elimination', entries, matches, drawMode: 'manual' })
  assert.deepEqual([...numbers].sort(), [['e1', 1], ['e2', 2], ['e3', 3], ['e4', 4], ['e5', 5]])
  assert.equal(numbers.has('e6'), false, 'no seed_order, no number')
})

test('before the draw every seed is shown, whatever was stored', () => {
  const entries = field(5)
  assert.deepEqual(shown(visibleSeedNumbers({ format: 'single_elimination', entries, matches: [], drawMode: 'auto-random' })), [1, 2, 3, 4, 5])
  assert.equal(visibleSeedNumbers({ format: 'single_elimination', entries: field(4, { unseeded: [1, 2, 3, 4] }), matches: [] }).size, 0, 'nobody seeded')
})

// Group playoff of eight: groups A (e1, e3, e5, e7) and B (e2, e4, e6, e8), two
// through from each. Standings rows as get_standings returns them.
const GROUPS = [{ id: 'gA', group_index: 0 }, { id: 'gB', group_index: 1 }]
const standing = (entry_id, rank, { played = 3, points = 0, diff = 0, score_for = 0 } = {}) => ({ entry_id, rank, played, points, diff, score_for })
const groupMatch = (id, group_id, a, b) => ({ id, stage: 'group', status: 'finished', group_id, round_number: 1, match_number: 1, side_a_entry_id: a, side_b_entry_id: b })
const set = (match_id, a, b, extra = {}) => ({ match_id, side_a_games: a, side_b_games: b, score_kind: 'set', ...extra })

test('group playoff: the cards number the playoff seeds of the "Start playoff" dialog, not the registration', () => {
  // Registration seeds e1…e8; e3 wins group A, e4 wins group B more clearly (more points per match).
  const entries = field(8)
  const groupStandings = {
    gA: [standing('e3', 1, { points: 2, diff: 2, score_for: 5 }), standing('e1', 2, { points: 2, diff: 1 }), standing('e5', 3), standing('e7', 4)],
    gB: [standing('e4', 1, { points: 3, diff: 6, score_for: 6 }), standing('e2', 2, { points: 1, diff: -1 }), standing('e6', 3), standing('e8', 4)],
  }
  // The playoff as generate_group_playoff lays it out: 1 v 4, 2 v 3 (crossed groups).
  const playoff = [
    { stage: 'winners', round_number: 1, match_number: 1, side_a_entry_id: 'e4', side_b_entry_id: 'e2' },
    { stage: 'winners', round_number: 1, match_number: 2, side_a_entry_id: 'e3', side_b_entry_id: 'e1' },
  ]
  const numbers = visibleSeedNumbers({ format: 'groups_playoff', entries, matches: playoff, groups: GROUPS, groupStandings })
  assert.deepEqual([...numbers], [['e4', 1], ['e3', 2], ['e1', 3], ['e2', 4]], 'winners first, then runners-up, each by results')
  assert.equal(numbers.has('e5'), false, 'not through: no number')
  // A consolation card of a player out of the playoff shows nothing; of a qualifier, the playoff seed.
  assert.equal(numbers.get('e1'), 3)
  // Before the playoff the group stage has no numbers.
  assert.equal(visibleSeedNumbers({ format: 'groups_playoff', entries, matches: [], groups: GROUPS, groupStandings }).size, 0)
})

test('groupPlayoffSeeds: per-match values, then game difference from the sets, then group order', () => {
  const groups = [{ id: 'gA', group_index: 0 }, { id: 'gB', group_index: 1 }, { id: 'gC', group_index: 2 }]
  // Winners: a1 two wins of two (points 2/2), b1 two of three (2/3), c1 three of three (3/3 = 2/2 = 1).
  // a1 and c1 tie on points and difference per match; c1 has the better game difference per match.
  const groupStandings = {
    gA: [standing('a1', 1, { played: 2, points: 2, diff: 4, score_for: 4 }), standing('a2', 2, { played: 2, points: 0, diff: 0, score_for: 2 })],
    gB: [standing('b1', 1, { played: 3, points: 2, diff: 6, score_for: 6 }), standing('b2', 2, { played: 3, points: 0, diff: 0, score_for: 3 })],
    gC: [standing('c1', 1, { played: 3, points: 3, diff: 6, score_for: 6 }), standing('c2', 2, { played: 3, points: 0, diff: 0, score_for: 3 })],
  }
  const matches = [
    groupMatch('mA', 'gA', 'a1', 'x'), // a1 +6 games in 2 matches: 3 per match
    groupMatch('mC', 'gC', 'x', 'c1'), // c1 +12 games in 3 matches: 4 per match
    { ...groupMatch('mU', 'gA', 'a1', 'x'), status: 'ready' }, // not finished: not counted
    { ...groupMatch('mW', null, 'a1', 'c1'), stage: 'winners' }, // playoff: not counted
  ]
  const sets = [
    set('mA', 6, 3), set('mA', 6, 3),
    set('mC', 0, 6), set('mC', 0, 6),
    set('mU', 6, 0), set('mW', 0, 6),
  ]
  const seeds = groupPlayoffSeeds({ groups, groupStandings, matches, sets, advance: 2 })
  // Runners-up are level on everything: group order decides among them.
  assert.deepEqual([...seeds.keys()], ['c1', 'a1', 'b1', 'a2', 'b2', 'c2'])
  assert.deepEqual([...groupPlayoffSeeds({ groups, groupStandings, advance: 1 }).keys()], ['a1', 'c1', 'b1'], 'without sets a1 and c1 tie: group order')
})

test('groupPlayoffSeeds: a deciding match tie-break counts one game; nothing played counts as zero', () => {
  const groups = [{ id: 'gA', group_index: 0 }, { id: 'gB', group_index: 1 }]
  const groupStandings = {
    gA: [standing('a1', 1, { played: 1, points: 1, diff: 1, score_for: 2 })],
    gB: [standing('b1', 1, { played: 1, points: 1, diff: 1, score_for: 2 }), standing('b0', 2, { played: 0 })],
  }
  const matches = [groupMatch('mA', 'gA', 'a1', 'x'), groupMatch('mB', 'gB', 'b1', 'y')]
  const sets = [
    // a1: 6:4 4:6 [10:8] → 11:10 = +1; b1: 6:4 4:6 7:6 → 17:16 = +1. Level on everything: group order.
    set('mA', 6, 4), set('mA', 4, 6), set('mA', null, null, { score_kind: 'match_tiebreak', side_a_tiebreak: 10, side_b_tiebreak: 8 }),
    set('mB', 6, 4), set('mB', 4, 6), set('mB', 7, 6),
  ]
  assert.deepEqual([...groupPlayoffSeeds({ groups, groupStandings, matches, sets, advance: 2 })], [['a1', 1], ['b1', 2], ['b0', 3]])
  // The match tie-break stays one game; b1 winning its third set 7:5 instead (+2) goes ahead.
  const wider = sets.map(s => (s.match_id === 'mB' && s.side_a_games === 7 ? { ...s, side_b_games: 5 } : s))
  assert.deepEqual([...groupPlayoffSeeds({ groups, groupStandings, matches, sets: wider, advance: 2 }).keys()], ['b1', 'a1', 'b0'])
})

test('advancePerGroup reads format_config like the server (2 when unset)', () => {
  assert.equal(advancePerGroup(null), 2)
  assert.equal(advancePerGroup({}), 2)
  assert.equal(advancePerGroup({ advance_per_group: 3 }), 3)
  assert.equal(advancePerGroup({ advance_per_group: '1' }), 1)
})

test('participantsBySeed: numbered entries by their number, then the rest in the seeding order', () => {
  const entries = field(5)
  assert.deepEqual(participantsBySeed(entries, new Map([['e4', 1], ['e2', 2]])).map(e => e.id), ['e4', 'e2', 'e1', 'e3', 'e5'])
  // A strict or tennis draw numbers by the seeding order: the list stays in it.
  assert.deepEqual(participantsBySeed(entries, new Map([['e1', 1], ['e2', 2]])).map(e => e.id), ['e1', 'e2', 'e3', 'e4', 'e5'])
})

test('no seed numbers without seeded lines: round robin, group stage, points formats', () => {
  const entries = field(5)
  const consolation = { stage: 'consolation', round_number: 1, match_number: 1, side_a_entry_id: 'e1', side_b_entry_id: 'e2' }
  const group = { stage: 'group', round_number: 1, match_number: 1, side_a_entry_id: 'e1', side_b_entry_id: 'e3' }
  assert.equal(visibleSeedNumbers({ format: 'round_robin', entries, matches: [{ ...group, stage: 'main' }, consolation] }).size, 0, 'round robin')
  assert.equal(visibleSeedNumbers({ format: 'round_robin', entries, matches: [] }).size, 0, 'round robin before the start')
  assert.equal(visibleSeedNumbers({ format: 'groups_playoff', entries, matches: [group, consolation] }).size, 0, 'group stage')
  assert.equal(visibleSeedNumbers({ format: 'groups_playoff', entries, matches: [] }).size, 0, 'groups before the draw')
  for (const format of ['americano', 'mexicano', 'team_americano', 'king_of_court', undefined]) {
    assert.equal(visibleSeedNumbers({ format, entries, matches: [] }).size, 0, String(format))
  }
})

test('seedingOrder: approved only, seed_order first, then entry time', () => {
  const entries = [
    { id: 'late', status: 'approved', seed_order: null, created_at: '2026-12-01T12:00:00Z' },
    { id: 'early', status: 'approved', seed_order: null, created_at: '2026-12-01T09:00:00Z' },
    { id: 'second', status: 'approved', seed_order: 2, created_at: '2026-12-01T08:00:00Z' },
    { id: 'first', status: 'approved', seed_order: 1, created_at: '2026-12-01T13:00:00Z' },
    { id: 'pending', status: 'pending', seed_order: 0, created_at: '2026-12-01T07:00:00Z' },
  ]
  assert.deepEqual(seedingOrder(entries).map(e => e.id), ['first', 'second', 'early', 'late'])
})
