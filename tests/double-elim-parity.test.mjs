import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createDatabase, asActor, fixture, reapplyForwardMigrations, assertDeniedUnchanged } from './helpers/database.mjs'

let ctx
before(async () => { ctx = await createDatabase() })
after(async () => { await ctx?.db.close() })

const matchesOf = async id => (await ctx.db.query(
  `select id, stage, round_number, match_number, side_a_entry_id a, side_b_entry_id b, winner_entry_id w, status,
     next_match_id, next_slot, loser_next_match_id, loser_next_slot, score_revision
   from matches where tournament_id=$1 order by stage, round_number, match_number`, [id])).rows

const label = m => `${m.stage === 'winners' ? 'W' : m.stage === 'losers' ? 'L' : 'GF'}${m.round_number}.${m.match_number}`

/**
 * Who can meet whom in the losers bracket, read from the stored links. Every
 * losers-bracket slot gets the set of upper-bracket matches its player may
 * have lost (a first-round BYE has no loser). Two players can already have
 * met when one lost in upper match x and the other in upper match y on the
 * road of x's winner (y reached from x by next_match_id), or the other way
 * round. Returns the losers-bracket matches that are really played (both
 * slots fed) with their two sets, and the first round where a rematch is
 * possible.
 */
function losersAnalysis(all) {
  const byId = new Map(all.map(m => [m.id, m]))
  const upper = all.filter(m => m.stage === 'winners')
  const reach = new Map()
  for (const m of upper) {
    const seen = new Set()
    for (let n = m.next_match_id && byId.get(m.next_match_id); n && n.stage === 'winners'; n = n.next_match_id && byId.get(n.next_match_id)) seen.add(n.id)
    reach.set(m.id, seen)
  }
  const met = (x, y) => reach.get(x)?.has(y) || reach.get(y)?.has(x)
  const memo = new Map()
  const slot = (id, side) => {
    const key = `${id}:${side}`
    if (memo.has(key)) return memo.get(key)
    const out = new Set()
    for (const f of all) {
      // A first-round BYE lost its losers-bracket link when it was drawn.
      if (f.loser_next_match_id === id && f.loser_next_slot === side && f.stage === 'winners') out.add(f.id)
      if (f.next_match_id === id && f.next_slot === side && f.stage === 'losers') for (const x of [...slot(f.id, 'A'), ...slot(f.id, 'B')]) out.add(x)
    }
    memo.set(key, out)
    return out
  }
  const played = []
  let first = null
  for (const m of all.filter(x => x.stage === 'losers').sort((p, q) => p.round_number - q.round_number || p.match_number - q.match_number)) {
    const A = slot(m.id, 'A'), B = slot(m.id, 'B')
    if (!A.size || !B.size) continue
    const rematch = [...A].some(x => [...B].some(y => met(x, y)))
    played.push({ m, A, B, rematch })
    if (rematch && first === null) first = m.round_number
  }
  return { played, first, byId }
}

for (const [n, expected] of [[8, 3], [16, 4], [32, 4], [64, 6], [128, 8]]) {
  test(`a full field of ${n}: no rematch is possible before losers round ${expected} (old drops allowed one in round 2)`, async () => {
    const t = await fixture(ctx, { status: 'registration_closed', count: n, format: 'double_elimination' })
    await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [t.id])
    const { first, played } = losersAnalysis(await matchesOf(t.id))
    assert.equal(first, expected)
    assert.equal(played.length, n - 2, 'every losers-bracket match is played')
  })
}

test('18 entries with strict seeding: the losers bracket pairs exactly like the PrintYourBrackets 18-seeded chart', async () => {
  const t = await fixture(ctx, { status: 'registration_closed', count: 18, format: 'double_elimination' })
  await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [t.id])
  const all = await matchesOf(t.id)
  const seed = id => t.entries.indexOf(id) + 1
  // Upper bracket as printed: preliminaries 16–17 and 15–18, then 8–9, 4–13, 5–12, 7–10, 3–14, 6–11.
  const w1 = all.filter(m => m.stage === 'winners' && m.round_number === 1 && m.a && m.b).map(m => `${label(m)} ${seed(m.a)}-${seed(m.b)}`)
  assert.deepEqual(w1, ['W1.2 16-17', 'W1.10 15-18'])
  const w2 = all.filter(m => m.stage === 'winners' && m.round_number === 2).map(m => [seed(m.a), seed(m.b)].filter(s => s > 0).join('-'))
  assert.deepEqual(w2, ['1', '8-9', '4-13', '5-12', '2', '7-10', '3-14', '6-11'])

  // The chart's match numbers in our upper bracket.
  const chart = { 1: 'W1.2', 2: 'W1.10', 3: 'W2.2', 4: 'W2.3', 5: 'W2.4', 6: 'W2.6', 7: 'W2.7', 8: 'W2.8', 9: 'W2.1', 10: 'W2.5',
    17: 'W3.1', 18: 'W3.2', 19: 'W3.3', 20: 'W3.4', 25: 'W4.1', 26: 'W4.2', 31: 'W5.1' }
  const L = (...nums) => nums.map(x => chart[x]).sort().join('+')
  // Chart losers bracket: each match as the upper-bracket losses its two players may come from.
  const pdf = [
    [L(1), L(10)], [L(2), L(9)], [L(7), L(8)], [L(4), L(5)], // 11, 12, 13, 14
    [L(1, 10), L(6)], [L(2, 9), L(3)], // 15, 16
    [L(1, 10, 6), L(17)], [L(7, 8), L(18)], [L(2, 9, 3), L(19)], [L(4, 5), L(20)], // 21–24
    [L(1, 10, 6, 17), L(7, 8, 18)], [L(2, 9, 3, 19), L(4, 5, 20)], // 27, 28
    [L(1, 10, 6, 17, 7, 8, 18), L(26)], [L(2, 9, 3, 19, 4, 5, 20), L(25)], // 29, 30
    [L(1, 10, 6, 17, 7, 8, 18, 26), L(2, 9, 3, 19, 4, 5, 20, 25)], // 32
    [L(1, 10, 6, 17, 7, 8, 18, 26, 2, 9, 3, 19, 4, 5, 20, 25), L(31)], // 33
  ].map(pair => pair.sort().join(' v '))
  const { played, byId } = losersAnalysis(all)
  const ours = played.map(({ A, B }) => [[...A].map(id => label(byId.get(id))).sort().join('+'), [...B].map(id => label(byId.get(id))).sort().join('+')].sort().join(' v '))
  assert.deepEqual([...ours].sort(), [...pdf].sort())
  // In board order too: top to bottom, round by round, as the chart prints it.
  assert.deepEqual(ours.slice(0, 2), [pdf[0], pdf[1]])
  assert.deepEqual(ours.slice(2, 6), [pdf[4], pdf[2], pdf[5], pdf[3]])
  assert.deepEqual(ours.slice(6, 10), pdf.slice(6, 10))
  assert.equal(played.length, 16)
  assert.equal(all.filter(m => m.stage === 'grand_final').length, 1, 'the second final is not drawn in advance')
})

for (const mode of ['manual', 'seeded', 'auto-random']) {
  for (const n of [9, 11, 13, 18, 21, 27, 40]) {
    test(`${mode}, ${n} entries: no rematch possible in the first two losers rounds`, async () => {
      const t = await fixture(ctx, { status: 'registration_closed', count: n, format: 'double_elimination' })
      await asActor(ctx, 'owner', 'select generate_bracket($1,$2)', [t.id, mode])
      const { first, played } = losersAnalysis(await matchesOf(t.id))
      assert.ok(first === null || first >= 3, `first possible rematch in losers round ${first}`)
      assert.equal(played.length, n - 2)
    })
  }
}

// ---------- Second grand final "if necessary" ----------

const sets = winnerA => JSON.stringify(winnerA
  ? [{ set_index: 1, side_a_games: 6, side_b_games: 2 }, { set_index: 2, side_a_games: 6, side_b_games: 3 }]
  : [{ set_index: 1, side_a_games: 2, side_b_games: 6 }, { set_index: 2, side_a_games: 3, side_b_games: 6 }])

async function save(match, winnerA) {
  await asActor(ctx, 'owner', 'select update_match_sets($1,$2::jsonb,(select score_revision from matches where id=$1))', [match.id, sets(winnerA)])
}

async function correct(match, winnerA) {
  const revision = (await ctx.db.query('select score_revision from matches where id=$1', [match.id])).rows[0].score_revision
  const result = { sets: JSON.parse(sets(winnerA)) }
  const preview = (await asActor(ctx, 'owner', 'select get_match_correction_preview($1,$2,$3) p', [match.id, JSON.stringify(result), revision])).rows[0].p
  await asActor(ctx, 'owner', 'select apply_match_correction($1,$2,$3,$4)', [match.id, JSON.stringify(result), revision, preview.token])
  return preview
}

// Seeds win every match up to the grand final: seed 1 from the upper bracket, seed 2 from the lower one.
async function toGrandFinal(n = 4, reset = true) {
  const t = await fixture(ctx, { status: 'registration_closed', count: n, format: 'double_elimination' })
  if (reset) await ctx.db.query(`update tournaments set format_config='{"double_gf_reset":true}' where id=$1`, [t.id])
  await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [t.id])
  await ctx.db.query("update tournaments set status='in_progress' where id=$1", [t.id])
  for (let guard = 0; guard < 200; guard++) {
    const ready = (await matchesOf(t.id)).filter(m => m.status !== 'finished' && m.a && m.b && m.stage !== 'grand_final')
    if (!ready.length) break
    const m = ready[0]
    await save(m, t.entries.indexOf(m.a) < t.entries.indexOf(m.b))
  }
  const gf = (await matchesOf(t.id)).filter(m => m.stage === 'grand_final')
  assert.equal(gf.length, 1)
  assert.equal(gf[0].a, t.entries[0], 'upper-bracket finalist on side A')
  assert.equal(gf[0].b, t.entries[1], 'lower-bracket finalist on side B')
  return { t, gf1: gf[0] }
}

const finals = async t => (await matchesOf(t.id)).filter(m => m.stage === 'grand_final')

test('second final: not needed when the upper-bracket finalist wins the grand final', async () => {
  const { t, gf1 } = await toGrandFinal()
  await save(gf1, true)
  const gf = await finals(t)
  assert.equal(gf.length, 1)
  assert.equal(gf[0].w, t.entries[0])
  assert.equal(gf[0].next_match_id, null)
  assert.equal((await matchesOf(t.id)).filter(m => m.status !== 'finished').length, 0, 'nothing is left to play')
})

test('second final: played after a win of the lower-bracket finalist, then decides the champion', async () => {
  const { t, gf1 } = await toGrandFinal(6)
  await save(gf1, false)
  let gf = await finals(t)
  assert.equal(gf.length, 2)
  const [first, second] = gf
  assert.equal(second.round_number, 2)
  assert.deepEqual([second.a, second.b, second.status], [t.entries[0], t.entries[1], 'ready'], 'same finalists, same sides')
  assert.deepEqual([first.next_match_id, first.next_slot, first.loser_next_match_id, first.loser_next_slot], [second.id, 'B', second.id, 'A'])
  await save(second, false)
  gf = await finals(t)
  assert.equal(gf[1].w, t.entries[1], 'the lower-bracket finalist becomes champion')
  assert.equal((await matchesOf(t.id)).filter(m => m.status !== 'finished').length, 0)
})

test('second final: off for tournaments without the option (existing ones)', async () => {
  const { t, gf1 } = await toGrandFinal(4, false)
  await save(gf1, false)
  const gf = await finals(t)
  assert.equal(gf.length, 1)
  assert.equal(gf[0].w, t.entries[1])
})

test('second final: correcting the first final removes it, correcting back brings it again', async () => {
  const { t, gf1 } = await toGrandFinal(5)
  await save(gf1, false)
  let [, second] = await finals(t)
  // A schedule row and a stopped live row go with the match.
  await ctx.db.query("insert into match_schedule(tournament_id,match_id,state,scheduled_at,time_kind) values ($1,$2,'draft',now(),'not_before')", [t.id, second.id])

  const preview = await correct(gf1, true)
  assert.deepEqual(preview.matches.map(m => m.id), [second.id], 'the correction preview names the second final')
  let gf = await finals(t)
  assert.equal(gf.length, 1, 'no second final after the upper-bracket finalist wins')
  assert.equal(gf[0].w, t.entries[0])
  assert.deepEqual([gf[0].next_match_id, gf[0].next_slot, gf[0].loser_next_match_id, gf[0].loser_next_slot], [null, null, null, null])
  assert.equal((await ctx.db.query('select count(*)::int n from match_schedule where match_id=$1', [second.id])).rows[0].n, 0)

  await correct(gf[0], false)
  gf = await finals(t)
  assert.equal(gf.length, 2, 'the second final is back')
  assert.notEqual(gf[1].id, second.id, 'as a new match: old forms and live sessions cannot write to it')
  assert.deepEqual([gf[1].a, gf[1].b, gf[1].status], [t.entries[0], t.entries[1], 'ready'])

  // Played second final: the correction resets it and, with the upper finalist winning, removes it.
  second = gf[1]
  await save(second, true)
  const p2 = await correct(gf[0], true)
  assert.equal(p2.matches.find(m => m.id === second.id)?.has_result, true)
  gf = await finals(t)
  assert.equal(gf.length, 1)
  assert.equal(gf[0].w, t.entries[0])
})

test('second final: a correction upstream (lower-bracket final) leaves no empty second final behind', async () => {
  const { t, gf1 } = await toGrandFinal(4)
  await save(gf1, false)
  assert.equal((await finals(t)).length, 2)
  const lbFinal = (await matchesOf(t.id)).find(m => m.next_match_id === gf1.id && m.stage === 'losers')
  const winnerWasA = lbFinal.w === lbFinal.a
  await correct(lbFinal, !winnerWasA)
  const gf = await finals(t)
  assert.equal(gf.length, 1, 'the second final waits until the first one is played again')
  assert.equal(gf[0].w, null)
  assert.equal(gf[0].status, 'ready')
  assert.equal(gf[0].b, winnerWasA ? lbFinal.b : lbFinal.a, 'the new lower-bracket finalist is in the final')
  await save(gf[0], true)
  assert.equal((await finals(t)).length, 1)
})

test('second final: the regular save path and live scoring both create and remove it', async () => {
  const { t, gf1 } = await toGrandFinal(4)
  // A changed result through the plain save (no confirmation) clears and replays the graph too.
  await save(gf1, false)
  assert.equal((await finals(t)).length, 2)
  await save(gf1, true)
  assert.equal((await finals(t)).length, 1)
  await save(gf1, false)
  const [, second] = await finals(t)

  // Live scoring of the second final, point by point to the end.
  await asActor(ctx, 'counter', 'select start_live_match($1,(select score_revision from matches where id=$1))', [second.id])
  for (let guard = 0; guard < 200; guard++) {
    const live = (await ctx.db.query('select revision, status from live_scores where match_id=$1', [second.id])).rows[0]
    if (live.status === 'finished') break
    await asActor(ctx, 'counter', "select record_point($1,'a',$2)", [second.id, live.revision])
  }
  const gf = await finals(t)
  assert.equal(gf[1].w, t.entries[0], 'live scoring decides the second final')
  assert.equal(gf[1].status, 'finished')
})

test('second final: a live first final won by the lower-bracket finalist creates it', async () => {
  const { t, gf1 } = await toGrandFinal(4)
  await asActor(ctx, 'counter', 'select start_live_match($1,(select score_revision from matches where id=$1))', [gf1.id])
  for (let guard = 0; guard < 200; guard++) {
    const live = (await ctx.db.query('select revision, status from live_scores where match_id=$1', [gf1.id])).rows[0]
    if (live.status === 'finished') break
    await asActor(ctx, 'counter', "select record_point($1,'b',$2)", [gf1.id, live.revision])
  }
  const gf = await finals(t)
  assert.equal(gf.length, 2)
  assert.deepEqual([gf[1].a, gf[1].b], [t.entries[0], t.entries[1]])
})

test('second final: the option is set before the start by organizers only', async () => {
  const t = await fixture(ctx, { status: 'registration_closed', count: 6, format: 'double_elimination' })
  const rev = async () => (await ctx.db.query('select settings_revision from tournaments where id=$1', [t.id])).rows[0].settings_revision
  const out = (await asActor(ctx, 'owner', 'select set_double_elim_final_reset($1,true,$2) r', [t.id, await rev()])).rows[0].r
  assert.equal(out.format_config.double_gf_reset, true)
  assert.equal(out.settings_revision, await rev())
  await assert.rejects(asActor(ctx, 'owner', 'select set_double_elim_final_reset($1,false,$2)', [t.id, (await rev()) - 1]), /drafts\.conflict/)
  await asActor(ctx, 'editor', 'select set_double_elim_final_reset($1,false,$2)', [t.id, await rev()])
  assert.equal((await ctx.db.query("select format_config->'double_gf_reset' v from tournaments where id=$1", [t.id])).rows[0].v, false)
  for (const actor of ['counter', 'outsider']) {
    await assertDeniedUnchanged(ctx, actor, 'select set_double_elim_final_reset($1,true,$2)', [t.id, await rev()])
  }
  await assert.rejects(asActor(ctx, 'anon', 'select set_double_elim_final_reset($1,true,0)', [t.id]), /permission denied/)
  await ctx.db.query("update tournaments set status='in_progress' where id=$1", [t.id])
  await assert.rejects(asActor(ctx, 'owner', 'select set_double_elim_final_reset($1,true,$2)', [t.id, await rev()]), /drafts\.rulesLocked/)
  const single = await fixture(ctx, { status: 'registration_closed', count: 4 })
  await assert.rejects(asActor(ctx, 'owner', 'select set_double_elim_final_reset($1,true,0)', [single.id]), /drafts\.finalResetDoubleElimOnly/)
  // Other format settings stay.
  const groups = await fixture(ctx, { status: 'registration_closed', count: 6, format: 'double_elimination' })
  await ctx.db.query(`update tournaments set format_config='{"keep":1}' where id=$1`, [groups.id])
  const r = (await ctx.db.query('select settings_revision from tournaments where id=$1', [groups.id])).rows[0].settings_revision
  await assert.rejects(asActor(ctx, 'owner', 'select set_double_elim_final_reset($1,null,$2)', [groups.id, r]), /Invalid settings/)
  await asActor(ctx, 'owner', 'select set_double_elim_final_reset($1,true,$2)', [groups.id, r])
  assert.deepEqual((await ctx.db.query('select format_config from tournaments where id=$1', [groups.id])).rows[0].format_config, { keep: 1, double_gf_reset: true })
})

test('internal helpers are closed to API roles; the migration replays safely', async () => {
  for (const sig of ['de_drop_xor(integer,integer)', 'de_sync_final_reset(uuid)']) {
    await assert.rejects(asActor(ctx, 'owner', `select ${sig.replace('(integer,integer)', '(5,2)').replace('(uuid)', "('00000000-0000-0000-0000-000000000000'::uuid)")}`), /permission denied/)
  }
  const { t, gf1 } = await toGrandFinal(4)
  await save(gf1, false)
  await reapplyForwardMigrations(ctx)
  assert.equal((await finals(t)).length, 2, 'a replay keeps the second final')
  const fresh = await fixture(ctx, { status: 'registration_closed', count: 18, format: 'double_elimination' })
  await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [fresh.id])
  assert.equal(losersAnalysis(await matchesOf(fresh.id)).first, 4)
})
