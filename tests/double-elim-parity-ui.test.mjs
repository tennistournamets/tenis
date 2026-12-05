import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { messages, lookup } from './helpers/messages.mjs'
import { createPayload, defaultCreateForm, formatConfig } from '../src/lib/tournamentCreate.js'
import { bracketRoundName, correctionMatchTitle, grandFinalLabel, matchStageRoundLabel } from '../src/lib/roundLabels.js'
import { finalMatch, tournamentChampion, unplayedMatches } from '../src/lib/tournamentChampion.js'
import { finalMatch as postFinal } from '../src/lib/aiPostFacts.js'

const t = key => key
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const m = (id, stage, round, extra = {}) => ({ id, stage, round_number: round, match_number: 1, status: 'pending',
  side_a_entry_id: 'a', side_b_entry_id: 'b', winner_entry_id: null, next_match_id: null, ...extra })
const won = (match, winner) => ({ ...match, status: 'finished', winner_entry_id: winner })

test('a new double elimination asks for the second final by default; other formats do not carry it', () => {
  assert.equal(defaultCreateForm().double_gf_reset, true)
  assert.deepEqual(createPayload({ ...defaultCreateForm(), format: 'double_elimination', name: 'DE' }, 'de').p_format_config, { double_gf_reset: true })
  assert.deepEqual(formatConfig({ ...defaultCreateForm(), format: 'double_elimination', double_gf_reset: false }), { double_gf_reset: false })
  assert.deepEqual(formatConfig({ ...defaultCreateForm(), format: 'single_elimination' }), {})
  assert.deepEqual(formatConfig({ ...defaultCreateForm(), format: 'groups_playoff', advance_per_group: 3 }), { advance_per_group: 3 })
})

test('the second final is named "Final 2" on the board and "Grand final 2" in lists', () => {
  assert.equal(bracketRoundName('grand_final', 1, 2, t), 'bracket.final')
  assert.equal(bracketRoundName('grand_final', 2, 2, t), 'bracket.finalReset')
  assert.equal(bracketRoundName('grand_final', 1, 1, t), 'bracket.final')
  assert.equal(grandFinalLabel(m('g1', 'grand_final', 1), t), 'mobile.matchStage.grand_final')
  assert.equal(grandFinalLabel(m('g2', 'grand_final', 2), t), 'bracket.grandFinalReset')
  assert.equal(matchStageRoundLabel(m('g2', 'grand_final', 2), {}, t), 'bracket.grandFinalReset')
  assert.equal(correctionMatchTitle(m('g2', 'grand_final', 2), [], t), 'bracket.grandFinalReset')
  // The match list heads it "Grand final 2", not "Grand final · Grand final 2".
  assert.match(read('src/components/TournamentMatchList.vue'), /if \(match\.stage === 'grand_final'\) return grandFinalLabel\(match, t\)\n  const round = roundLabel\(match\)/)
})

test('champion: the second final decides once it exists, the first one when it was not needed', () => {
  const lbFinal = won(m('l', 'losers', 2, { next_match_id: 'g1' }), 'b')
  const first = m('g1', 'grand_final', 1)
  // Upper-bracket finalist (side A) wins the first final: no second final, done.
  const done = [lbFinal, won(first, 'a')]
  assert.equal(tournamentChampion({ format: 'double_elimination', matches: done }).entryId, 'a')
  assert.deepEqual(unplayedMatches('double_elimination', done), [])
  // Lower-bracket finalist wins it: the second final is linked from the first and still to play.
  const linked = won({ ...first, next_match_id: 'g2' }, 'b')
  const second = m('g2', 'grand_final', 2)
  assert.equal(finalMatch('double_elimination', [lbFinal, linked, second]).id, 'g2')
  assert.equal(tournamentChampion({ format: 'double_elimination', matches: [lbFinal, linked, second] }), null)
  assert.deepEqual(unplayedMatches('double_elimination', [lbFinal, linked, second]).map(x => x.id), ['g2'])
  assert.equal(tournamentChampion({ format: 'double_elimination', matches: [lbFinal, linked, won(second, 'a')] }).entryId, 'a')
  assert.equal(postFinal({ format: 'double_elimination' }, [lbFinal, linked, second]).id, 'g2')
  assert.equal(postFinal({ format: 'double_elimination' }, done).id, 'g1')
})

test('the board, the wizard and the settings show the option in every language', () => {
  for (const locale of Object.keys(messages)) {
    for (const key of ['bracket.finalReset', 'bracket.grandFinalReset', 'admin.finalReset', 'admin.finalResetHint',
      'admin.finalResetIfNeeded', 'admin.finalResetPending', 'admin.finalResetNotNeeded', 'admin.bracketPlanDEReset']) {
      assert.equal(typeof lookup(locale, key), 'string', `${locale}: ${key}`)
    }
  }
  const board = read('src/components/DoubleElimBoard.vue')
  assert.match(board, /finalReset: \{ type: Boolean/)
  assert.match(board, /admin\.finalResetIfNeeded/)
  assert.match(board, /admin\.finalResetNotNeeded/)
  assert.match(read('src/views/AdminTournamentCreateView.vue'), /v-model="form\.double_gf_reset"/)
  const settings = read('src/components/admin/TournamentSettingsForm.vue')
  assert.match(settings, /v-model="settingsForm\.double_gf_reset"/)
  assert.match(settings, /set_double_elim_final_reset/)
  for (const view of ['src/views/AdminTournamentView.vue', 'src/views/PublicTournamentView.vue']) {
    assert.match(read(view), /:final-reset="tournament\?\.format_config\?\.double_gf_reset === true"/)
  }
})
