import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRAW_MODES, detectDrawMode, seedPositions, seedingOrder, storedDrawMode, visibleSeedNumbers } from '../src/lib/seedNumbers.js'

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

test('before the draw and in a group playoff every seed is shown, whatever was stored', () => {
  const entries = field(5)
  assert.deepEqual(shown(visibleSeedNumbers({ format: 'single_elimination', entries, matches: [], drawMode: 'auto-random' })), [1, 2, 3, 4, 5])
  assert.deepEqual(shown(visibleSeedNumbers({ format: 'groups_playoff', entries, matches: firstRound(RANDOM_8, 'winners'), drawMode: 'auto-random' })), [1, 2, 3, 4, 5])
  assert.equal(visibleSeedNumbers({ format: 'single_elimination', entries: field(4, { unseeded: [1, 2, 3, 4] }), matches: [] }).size, 0, 'nobody seeded')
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
