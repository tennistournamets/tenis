import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { messages, lookup } from './helpers/messages.mjs'
import {
  consolationAvailable, consolationCandidates, consolationDeletable, consolationHeading, consolationMatches, consolationTitle,
  eliminatedEntryIds, isConsolationMatch, normalizeConsolationLabel, structureMatches,
} from '../src/lib/consolation.js'
import { correctionMatchTitle, knockoutTotals, matchRoundName, matchStageRoundLabel } from '../src/lib/roundLabels.js'
import { finishConfirmation, tournamentChampion, unplayedMatches } from '../src/lib/tournamentChampion.js'
import { rosterMismatch } from '../src/lib/groupsFlow.js'
import { planSchedule } from '../src/lib/autoSchedule.js'
import { errorKey } from '../src/lib/errorMessages.js'

const t = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key)
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const m = (id, stage, round, extra = {}) => ({ id, stage, round_number: round, match_number: 1, status: 'pending',
  side_a_entry_id: 'a', side_b_entry_id: 'b', winner_entry_id: null, next_match_id: null, loser_next_match_id: null, ...extra })
const won = (match, winner) => ({ ...match, status: 'finished', winner_entry_id: winner })
const extra = (n, extraFields = {}) => m(`c${n}`, 'consolation', 1, { match_number: n, ...extraFields })

test('consolation matches are split from the structure and keep the order they were added in', () => {
  const list = [m('r1', 'main', 1), extra(2, { label: 'B' }), m('r2', 'main', 2), extra(1)]
  assert.deepEqual(structureMatches(list).map(x => x.id), ['r1', 'r2'])
  assert.deepEqual(consolationMatches(list).map(x => x.id), ['c1', 'c2'])
  const plain = [m('r1', 'main', 1)]
  assert.equal(structureMatches(plain), plain, 'no copy without consolation matches')
  assert.equal(isConsolationMatch(extra(1)), true)
  assert.equal(isConsolationMatch(m('g', 'group', 1)), false)
})

test('names: the caption, or a numbered "Consolation match" without one', () => {
  assert.equal(normalizeConsolationLabel('  Par   5.\tvietu  '), 'Par 5. vietu')
  assert.equal(consolationTitle(extra(3, { label: 'Par 5. vietu' }), t), 'Par 5. vietu')
  assert.equal(consolationTitle(extra(3), t), 'consolation.matchN:{"n":3}')
  assert.equal(consolationHeading(extra(3, { label: 'Par 5. vietu' }), t), 'consolation.match · Par 5. vietu')
  assert.equal(consolationHeading(extra(3), t), 'consolation.matchN:{"n":3}')
  // Round labels everywhere (board lists, schedule, score tab, correction preview, finish dialog).
  const c = extra(2, { label: 'For 5th place' })
  const all = [m('f', 'main', 3), c]
  assert.deepEqual(knockoutTotals(all, 'single_elimination'), { main: 3 }, 'consolation matches are not a round')
  assert.equal(matchRoundName(c, knockoutTotals(all, 'single_elimination'), t), 'consolation.match · For 5th place')
  assert.equal(matchRoundName(c, knockoutTotals(all, 'round_robin'), t), 'consolation.match · For 5th place', 'not a tour')
  assert.equal(matchStageRoundLabel(c, {}, t), 'consolation.match · For 5th place')
  assert.equal(correctionMatchTitle(c, all, t), 'consolation.match · For 5th place', 'no "№" suffix')
})

test('availability mirrors add_consolation_match; deleting mirrors delete_consolation_match', () => {
  const bracket = [m('r1', 'main', 1)]
  assert.equal(consolationAvailable({ format: 'single_elimination', status: 'in_progress', matches: bracket }), true)
  assert.equal(consolationAvailable({ format: 'round_robin', status: 'registration_closed', matches: bracket }), true)
  assert.equal(consolationAvailable({ format: 'single_elimination', status: 'in_progress', matches: [] }), false)
  assert.equal(consolationAvailable({ format: 'single_elimination', status: 'in_progress', matches: [extra(1)] }), false)
  assert.equal(consolationAvailable({ format: 'single_elimination', status: 'completed', matches: bracket }), false)
  for (const format of ['americano', 'mexicano', 'team_americano', 'king_of_court']) {
    assert.equal(consolationAvailable({ format, status: 'in_progress', matches: bracket }), false, format)
  }
  assert.equal(consolationDeletable(extra(1)), true)
  assert.equal(consolationDeletable(m('r1', 'main', 1)), false)
  assert.equal(consolationDeletable(won(extra(1), 'a')), false)
  assert.equal(consolationDeletable(extra(1, { side_a_score: 1, side_b_score: 0 })), false)
  assert.equal(consolationDeletable(extra(1), { sets: [{ set_index: 1 }] }), false)
  assert.equal(consolationDeletable(extra(1), { live: { status: 'active' } }), false)
  assert.equal(consolationDeletable(extra(1), { live: { status: 'stopped' } }), true)
})

test('players already out: knockout losers without a losers-bracket route, groups left out of the playoff', () => {
  // Single elimination: both semifinal losers are out, the finalists are not.
  const se = [
    won(m('s1', 'main', 1, { side_a_entry_id: 'p1', side_b_entry_id: 'p4', next_match_id: 'f' }), 'p1'),
    won(m('s2', 'main', 1, { side_a_entry_id: 'p2', side_b_entry_id: 'p3', next_match_id: 'f' }), 'p3'),
    m('f', 'main', 2, { side_a_entry_id: 'p1', side_b_entry_id: 'p3' }),
    won(extra(1, { side_a_entry_id: 'p4', side_b_entry_id: 'p2' }), 'p2'),
  ]
  assert.deepEqual([...eliminatedEntryIds('single_elimination', se)].sort(), ['p2', 'p4'])
  // A BYE knocks nobody out.
  assert.deepEqual([...eliminatedEntryIds('single_elimination', [won(m('b', 'main', 1, { side_b_entry_id: null }), 'a')])], [])
  // Double elimination: an upper-bracket loss drops to the lower bracket, a lower-bracket loss is out;
  // the first grand final's loser is out only when no second final follows.
  const de = [
    won(m('w1', 'winners', 1, { side_a_entry_id: 'p1', side_b_entry_id: 'p2', loser_next_match_id: 'l1' }), 'p1'),
    won(m('l1', 'losers', 1, { side_a_entry_id: 'p2', side_b_entry_id: 'p3' }), 'p3'),
    won(m('g1', 'grand_final', 1, { side_a_entry_id: 'p1', side_b_entry_id: 'p3', loser_next_match_id: 'g2' }), 'p3'),
  ]
  assert.deepEqual([...eliminatedEntryIds('double_elimination', de)], ['p2'])
  const noReset = [...de.slice(0, 2), won(m('g1', 'grand_final', 1, { side_a_entry_id: 'p1', side_b_entry_id: 'p3' }), 'p1')]
  assert.deepEqual([...eliminatedEntryIds('double_elimination', noReset)].sort(), ['p2', 'p3'])
  // Groups: before the playoff nobody is out; afterwards everybody it left out is.
  const groups = [won(m('g', 'group', 1, { side_a_entry_id: 'p1', side_b_entry_id: 'p2' }), 'p1'), won(m('h', 'group', 1001, { side_a_entry_id: 'p3', side_b_entry_id: 'p4' }), 'p3')]
  assert.deepEqual([...eliminatedEntryIds('groups_playoff', groups)], [])
  const withPlayoff = [...groups, m('k', 'winners', 1, { side_a_entry_id: 'p1', side_b_entry_id: 'p3' })]
  assert.deepEqual([...eliminatedEntryIds('groups_playoff', withPlayoff)].sort(), ['p2', 'p4'])
  // All-play-all formats knock nobody out.
  assert.deepEqual([...eliminatedEntryIds('round_robin', [won(m('r', 'main', 1), 'a')])], [])

  // The dialog lists them first, then the rest of the approved field, each part by name.
  const entries = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => ({ id, status: i === 4 ? 'pending' : 'approved', display_name: ['Dan', 'Ann', 'Cid', 'Bob', 'Eve'][i] }))
  const { eliminated, others } = consolationCandidates({ format: 'single_elimination', matches: se, entries })
  assert.deepEqual(eliminated.map(e => e.display_name), ['Ann', 'Bob'])
  assert.deepEqual(others.map(e => e.display_name), ['Cid', 'Dan'], 'pending entries cannot play')
})

test('champion and finishing ignore consolation matches', () => {
  // Round robin: an unplayed consolation match does not hold the champion back.
  const rr = [won(m('r1', 'main', 1, { side_a_entry_id: 'a', side_b_entry_id: 'b' }), 'a'), extra(1, { side_a_entry_id: 'a', side_b_entry_id: 'b' })]
  const standings = [{ entry_id: 'a', rank: 1 }, { entry_id: 'b', rank: 2 }]
  assert.equal(tournamentChampion({ format: 'round_robin', status: 'in_progress', matches: rr, standings })?.entryId, 'a')
  // Nor does a played consolation match alone make a champion.
  const onlyExtra = [m('r1', 'main', 1), won(extra(1), 'a')]
  assert.equal(tournamentChampion({ format: 'round_robin', status: 'in_progress', matches: onlyExtra, standings }), null)
  // Knockout: the final decides; the finish dialog lists only bracket matches.
  const se = [won(m('f', 'main', 1), 'a'), extra(1)]
  assert.equal(tournamentChampion({ format: 'single_elimination', matches: se })?.entryId, 'a')
  assert.deepEqual(unplayedMatches('single_elimination', se), [])
  assert.equal(finishConfirmation({ format: 'single_elimination', matches: se, t }).unplayed, 0)
  // The field is the structure.
  assert.equal(rosterMismatch([{ id: 'a' }, { id: 'b' }], [m('f', 'main', 1), extra(1, { side_a_entry_id: 'x', side_b_entry_id: 'a' })]).stale, false)
})

test('automatic schedule: a consolation match waits for nothing but its players and gives way to the bracket on a tie', () => {
  const groupMatch = (id, a, b) => m(id, 'group', 1, { side_a_entry_id: a, side_b_entry_id: b, group_id: 'g1' })
  const matches = [
    groupMatch('g1', 'p1', 'p2'),
    groupMatch('g2', 'p3', 'p4'),
    m('k', 'winners', 1, { side_a_entry_id: null, side_b_entry_id: null }),
    extra(1, { side_a_entry_id: 'p5', side_b_entry_id: 'p6' }),
    extra(2, { side_a_entry_id: 'p1', side_b_entry_id: 'p5' }),
  ]
  const result = planSchedule({ tournament: { format: 'groups_playoff' }, matches, courts: [{ id: 'c1', sort_order: 1 }, { id: 'c2', sort_order: 2 }],
    startAt: '2026-10-10T10:00:00.000Z', matchMinutes: 60, restMinutes: 15, now: '2026-10-10T10:00:00.000Z' })
  assert.equal(result.ok, true)
  const at = Object.fromEntries(result.rows.map(r => [r.match_id, r.scheduled_at.slice(11, 16)]))
  // Group matches take the two courts first; the consolation match then starts
  // without waiting for the group stage, and p1 / p5 rest between their matches.
  assert.equal(at.g1, '10:00')
  assert.equal(at.g2, '10:00')
  assert.equal(at.c1, '11:00')
  assert.equal(at.c2, '12:15')

  // On a tie the bracket goes first: a consolation match fills the court time it leaves.
  const tie = planSchedule({ tournament: { format: 'double_elimination' },
    matches: [extra(1, { side_a_entry_id: 'x1', side_b_entry_id: 'x2' }), m('w3', 'winners', 3, { side_a_entry_id: 'y1', side_b_entry_id: 'y2' })],
    courts: [{ id: 'c1', sort_order: 1 }], startAt: '2026-10-10T10:00:00.000Z', matchMinutes: 60, now: '2026-10-10T10:00:00.000Z' })
  assert.deepEqual(tie.rows.map(r => [r.match_id, r.scheduled_at.slice(11, 16)]), [['w3', '10:00'], ['c1', '11:00']])
})

test('mobile match list: TBD — TBD is no win; consolation matches have their own heading and filter', () => {
  const list = read('src/components/TournamentMatchList.vue')
  assert.doesNotMatch(list, /'mobile-match__winner': match\.winner_entry_id === match\.side_[ab]_entry_id/)
  assert.match(list, /Boolean\(entryId && match\.winner_entry_id\)/)
  assert.match(list, /isConsolationMatch\(match\)\) return consolationHeading/)
})

test('boards, tables and the champion get the structure; the block, the schedule and the lists get consolation matches', () => {
  const admin = read('src/views/AdminTournamentView.vue')
  const pub = read('src/views/PublicTournamentView.vue')
  for (const view of [admin, pub]) {
    assert.match(view, /<DoubleElimBoard[\s\S]*?:matches="(displayMatches|bracketMatches)"/)
    assert.match(view, /<ConsolationMatches/)
    assert.doesNotMatch(view, /<RoundRobinCrossTable[^>]*:matches="matches"/)
  }
  assert.match(admin, /const displayMatches = computed\(\(\) =>\s*bracketEditing\.value \? localMatches\.value : bracketMatches\.value/)
  assert.match(admin, /<ScheduleBoard[\s\S]*?:matches="matches"/)
  assert.match(admin, /<ConsolationMatchModal/)
})

test('translations: every consolation key in all four languages; server codes map to them', () => {
  const keys = Object.keys(messages.ru.consolation)
  const flat = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${prefix}${k}.`) : [`${prefix}${k}`]))
  for (const locale of ['ru', 'en', 'lt', 'lv']) {
    assert.deepEqual(flat(messages[locale].consolation).sort(), flat(messages.ru.consolation).sort(), locale)
    assert.ok(lookup(locale, 'mobile.matchStage.consolation'), locale)
  }
  assert.ok(keys.includes('title'))
  assert.equal(messages.lv.consolation.title, 'Gandarījuma spēles')
  assert.equal(messages.lt.consolation.title, 'Paguodos mačai')
  assert.equal(messages.en.consolation.title, 'Consolation matches')
  assert.equal(messages.ru.consolation.title, 'Утешительные матчи')
  for (const code of ['unavailable', 'sidesRequired', 'sameEntry', 'notApproved', 'labelTooLong', 'notConsolation', 'started']) {
    assert.equal(errorKey(`consolation.${code}`), `consolation.errors.${code}`)
    for (const locale of ['ru', 'en', 'lt', 'lv']) assert.ok(lookup(locale, `consolation.errors.${code}`), `${locale} ${code}`)
  }
})

test('a long caption stays on one line: the card keeps its row, the full text is in title', () => {
  const block = read('src/components/ConsolationMatches.vue')
  assert.match(block, /<span class="consolation__label" :title="consolationTitle\(match, t\)">\{\{ consolationTitle\(match, t\) \}\}<\/span>/)
  const rule = block.match(/\.consolation__label \{([^}]*)\}/)?.[1] || ''
  for (const decl of ['white-space: nowrap', 'overflow: hidden', 'text-overflow: ellipsis', 'min-width: 0']) {
    assert.ok(rule.includes(decl), decl)
  }
  assert.doesNotMatch(rule, /overflow-wrap/, 'no wrapping onto a second line')
  // The unwrapped text must not widen the item's column (and the card) past its grid cell.
  assert.match(block, /\.consolation__item \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
  // The caption row keeps one height whatever the text, with or without the delete button.
  assert.match(block, /\.consolation__caption \{[^}]*min-height: 36px/)
})
