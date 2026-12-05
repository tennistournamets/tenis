import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createDatabase, asActor, fixture, matches, assertDeniedUnchanged, reapplyForwardMigrations, winningSets } from './helpers/database.mjs'

// Consolation matches: extra matches the organizer adds outside the bracket.
// They are played, scored and scheduled like any match but never move anyone
// in the bracket, never count in a table and never decide the champion.

let ctx
before(async () => { ctx = await createDatabase() })
after(async () => { await ctx?.db.close() })

const add = (actor, t, a, b, label = null) =>
  asActor(ctx, actor, 'select add_consolation_match($1,$2,$3,$4) id', [t.id, a, b, label]).then(r => r.rows[0].id)
const remove = (actor, id) => asActor(ctx, actor, 'select delete_consolation_match($1)', [id])
const row = async id => (await ctx.db.query('select * from matches where id=$1', [id])).rows[0]
const bracketRows = async id => (await ctx.db.query(
  `select id, stage, round_number, match_number, side_a_entry_id, side_b_entry_id, winner_entry_id, status, side_a_score, side_b_score
   from matches where tournament_id=$1 and stage::text <> 'consolation' order by stage, round_number, match_number`, [id])).rows
const losingSets = JSON.stringify(JSON.parse(winningSets).map(s => ({ ...s, side_a_games: 0, side_b_games: 6 })))

async function save(actor, id, sets = winningSets) {
  return asActor(ctx, actor, 'select update_match_sets($1,$2,$3)', [id, sets, (await row(id)).score_revision])
}

async function drawn(options = {}) {
  const t = await fixture(ctx, { status: 'registration_closed', isPublic: true, ...options })
  if (options.format === 'round_robin') await asActor(ctx, 'owner', 'select generate_round_robin($1)', [t.id])
  else await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [t.id])
  return t
}
const start = t => ctx.db.query("update tournaments set status='in_progress' where id=$1", [t.id])

test('owner and editor add a consolation match; it is a plain row outside the bracket', async () => {
  const t = await drawn({ count: 8 })
  const before = await bracketRows(t.id)
  const first = await add('owner', t, t.entries[7], t.entries[6], '  Par   5.  vietu ')
  const second = await add('editor', t, t.entries[5], t.entries[4])
  const m = await row(first)
  assert.equal(m.stage, 'consolation')
  assert.deepEqual([m.round_number, m.match_number, m.status, m.label], [1, 1, 'ready', 'Par 5. vietu'])
  assert.deepEqual([m.next_match_id, m.next_slot, m.loser_next_match_id, m.loser_next_slot, m.group_id], [null, null, null, null, null])
  assert.deepEqual([(await row(second)).match_number, (await row(second)).label], [2, null])
  assert.deepEqual(await bracketRows(t.id), before, 'the bracket is untouched')

  // The snapshot carries them (with the caption) to the public page.
  const snap = (await asActor(ctx, 'anon', 'select get_tournament_sync_state($1) s', [t.id])).rows[0].s
  assert.equal(snap.matches.find(x => x.id === first).label, 'Par 5. vietu')
  assert.equal(snap.matches.filter(x => x.stage === 'consolation').length, 2)
})

test('only owners and editors manage them; counters, outsiders, anon and platform admins cannot', async () => {
  const t = await drawn()
  for (const actor of ['counter', 'outsider', 'anon', 'platform_admin']) {
    await assertDeniedUnchanged(ctx, actor, 'select add_consolation_match($1,$2,$3,null)', [t.id, t.entries[0], t.entries[1]],
      /Not allowed|permission denied/)
  }
  const id = await add('owner', t, t.entries[0], t.entries[1])
  for (const actor of ['counter', 'outsider', 'anon', 'platform_admin']) {
    await assertDeniedUnchanged(ctx, actor, 'select delete_consolation_match($1)', [id], /Not allowed|permission denied/)
  }
  // The internal helper is closed to API roles.
  for (const actor of ['owner', 'anon']) {
    await assert.rejects(asActor(ctx, actor, 'select prune_consolation_matches($1)', [t.id]), /permission denied/)
  }
})

test('validation: two different approved entries of this tournament, a short caption, after the draw, not in points formats', async () => {
  const t = await drawn({ count: 4 })
  const other = await drawn({ count: 4 })
  const check = (sql, params, error) => assertDeniedUnchanged(ctx, 'owner', sql, params, error)
  const q = 'select add_consolation_match($1,$2,$3,$4)'
  await check(q, [t.id, t.entries[0], t.entries[0], null], /consolation.sameEntry/)
  await check(q, [t.id, t.entries[0], null, null], /consolation.sidesRequired/)
  await check(q, [t.id, t.entries[0], other.entries[1], null], /consolation.notApproved/)
  await ctx.db.query("update entries set status='rejected' where id=$1", [t.entries[3]])
  await check(q, [t.id, t.entries[0], t.entries[3], null], /consolation.notApproved/)
  await check(q, [t.id, t.entries[0], t.entries[1], 'x'.repeat(61)], /consolation.labelTooLong/)
  assert.equal((await row(await add('owner', t, t.entries[0], t.entries[1], 'y'.repeat(60)))).label.length, 60)
  assert.equal((await row(await add('owner', t, t.entries[0], t.entries[1], '   '))).label, null, 'blank caption = none')

  const empty = await fixture(ctx, { status: 'registration_closed' })
  await check(q, [empty.id, empty.entries[0], empty.entries[1], null], /consolation.unavailable/)
  const done = await drawn()
  await ctx.db.query("update tournaments set status='completed' where id=$1", [done.id])
  await check(q, [done.id, done.entries[0], done.entries[1], null], /consolation.unavailable/)

  const padel = await fixture(ctx, { sport: 'padel', category: 'doubles', pairing: 'pick_random', format: 'americano', status: 'registration_closed', count: 8, scoringConfig: { points_per_match: 24 } })
  await check(q, [padel.id, padel.entries[0], padel.entries[1], null], /consolation.unavailable/)
})

test('deleting: only a match that has not started; its schedule goes with it', async () => {
  const t = await drawn()
  await start(t)
  const played = await add('owner', t, t.entries[0], t.entries[1])
  const live = await add('owner', t, t.entries[2], t.entries[3])
  const free = await add('owner', t, t.entries[0], t.entries[2])
  await save('counter', played)
  await asActor(ctx, 'counter', 'select start_live_match($1,$2)', [live, (await row(live)).score_revision])
  await assertDeniedUnchanged(ctx, 'owner', 'select delete_consolation_match($1)', [played], /consolation.started/)
  await assertDeniedUnchanged(ctx, 'editor', 'select delete_consolation_match($1)', [live], /consolation.started/)
  const bracketMatch = (await bracketRows(t.id))[0]
  await assertDeniedUnchanged(ctx, 'owner', 'select delete_consolation_match($1)', [bracketMatch.id], /consolation.notConsolation/)

  const court = (await ctx.db.query("insert into courts(tournament_id,name) values ($1,'Court 1') returning id", [t.id])).rows[0].id
  await asActor(ctx, 'owner', 'select set_match_schedule($1,$2,$3,$4,$5,true)', [free, court, '2026-12-10T10:00:00Z', 'fixed', 1])
  await remove('editor', free)
  assert.equal(await row(free), undefined)
  assert.equal((await ctx.db.query('select count(*)::int n from match_schedule where match_id=$1', [free])).rows[0].n, 0)
})

test('scoring: the counter plays them (manual and live); nothing moves in the bracket', async () => {
  const t = await drawn({ count: 4 })
  await start(t)
  const before = await bracketRows(t.id)
  const manual = await add('owner', t, t.entries[3], t.entries[2])
  const live = await add('owner', t, t.entries[1], t.entries[0])

  await save('counter', manual, losingSets)
  const m = await row(manual)
  assert.deepEqual([m.status, m.winner_entry_id, m.side_a_score, m.side_b_score], ['finished', t.entries[2], 0, 2])

  await asActor(ctx, 'counter', 'select start_live_match($1,$2)', [live, (await row(live)).score_revision])
  for (let i = 0; i < 48; i++) {
    const state = (await ctx.db.query('select revision, status from live_scores where match_id=$1', [live])).rows[0]
    if (state.status !== 'active') break
    await asActor(ctx, 'counter', "select record_point($1,'a',$2)", [live, state.revision])
  }
  const l = await row(live)
  assert.deepEqual([l.status, l.winner_entry_id], ['finished', t.entries[1]])
  assert.deepEqual(await bracketRows(t.id), before, 'no bracket match got a player or a result')

  // A correction of a consolation result touches nothing else either.
  const revision = (await row(manual)).score_revision
  const result = { sets: JSON.parse(winningSets) }
  const preview = (await asActor(ctx, 'owner', 'select get_match_correction_preview($1,$2,$3) p', [manual, JSON.stringify(result), revision])).rows[0].p
  await asActor(ctx, 'owner', 'select apply_match_correction($1,$2,$3,$4)', [manual, JSON.stringify(result), revision, preview.token])
  assert.equal((await row(manual)).winner_entry_id, t.entries[3])
  assert.deepEqual(await bracketRows(t.id), before)
})

test('single elimination: the champion and every bracket match stay as played', async () => {
  const t = await drawn({ count: 4 })
  await start(t)
  const extra = await add('owner', t, t.entries[3], t.entries[2], 'Par 3. vietu')
  for (const m of (await bracketRows(t.id)).filter(x => x.round_number === 1)) await save('owner', m.id)
  const final = (await bracketRows(t.id)).find(x => x.round_number === 2)
  await save('owner', final.id)
  await save('owner', extra, losingSets)
  const after = await bracketRows(t.id)
  assert.equal(after.find(x => x.round_number === 2).winner_entry_id, t.entries[0])
  assert.equal(after.length, 3)
  // An unplayed consolation match never stands in the way of finishing.
  const other = await add('owner', t, t.entries[1], t.entries[3])
  const rev = (await ctx.db.query('select settings_revision from tournaments where id=$1', [t.id])).rows[0].settings_revision
  await asActor(ctx, 'owner', 'select update_tournament_settings($1,$2,$3)', [t.id, JSON.stringify({ status: 'completed' }), rev])
  assert.equal((await ctx.db.query('select status from tournaments where id=$1', [t.id])).rows[0].status, 'completed')
  assert.equal((await row(other)).status, 'ready')
  // Deleting the unplayed one is still possible; adding is not.
  await remove('owner', other)
  await assertDeniedUnchanged(ctx, 'owner', 'select add_consolation_match($1,$2,$3,null)', [t.id, t.entries[1], t.entries[3]], /consolation.unavailable/)
})

test('round robin: the table ignores consolation results', async () => {
  const t = await drawn({ count: 4, format: 'round_robin' })
  await start(t)
  const table = async () => (await asActor(ctx, 'anon', 'select get_standings($1,null) s', [t.id])).rows.map(r => r.s)
  for (const m of (await bracketRows(t.id)).slice(0, 3)) await save('owner', m.id)
  const before = await table()
  const extra = await add('owner', t, t.entries[3], t.entries[0])
  await save('owner', extra)
  assert.deepEqual(await table(), before)
  const snap = (await asActor(ctx, 'anon', 'select get_tournament_sync_state($1) s', [t.id])).rows[0].s
  assert.equal(snap.standings.reduce((sum, r) => sum + r.played, 0), 6, 'three bracket matches, two players each')
  assert.equal((await ctx.db.query('select tournament_roster_stale($1) s', [t.id])).rows[0].s, false)
})

test('groups: group tables and the playoff ignore consolation matches', async () => {
  const t = await fixture(ctx, { status: 'registration_closed', format: 'groups_playoff', count: 8, isPublic: true })
  await asActor(ctx, 'owner', 'select generate_groups($1,2)', [t.id])
  await start(t)
  const extra = await add('owner', t, t.entries[0], t.entries[1])
  await save('owner', extra)
  for (const m of await bracketRows(t.id)) await save('owner', m.id)
  const snap = (await asActor(ctx, 'anon', 'select get_tournament_sync_state($1) s', [t.id])).rows[0].s
  for (const rows of Object.values(snap.group_standings)) assert.equal(rows.reduce((sum, r) => sum + r.played, 0), 12)
  await asActor(ctx, 'owner', 'select generate_group_playoff($1)', [t.id])
  assert.ok((await bracketRows(t.id)).some(m => m.stage === 'winners'))
  assert.equal((await row(extra)).status, 'finished', 'the playoff keeps the consolation match')
})

test('double elimination: losers keep their route, the grand final and the second final are untouched', async () => {
  const t = await drawn({ count: 4, format: 'double_elimination' })
  await ctx.db.query(`update tournaments set format_config='{"double_gf_reset":true}' where id=$1`, [t.id])
  await start(t)
  const extra = await add('owner', t, t.entries[2], t.entries[3])
  await save('owner', extra)
  const all = await bracketRows(t.id)
  assert.equal(all.filter(m => m.stage === 'grand_final').length, 1)
  assert.ok(all.every(m => m.status !== 'finished' || !m.side_a_score), 'no bracket result')
})

test('football: a consolation match may end level; an entered shootout decides it', async () => {
  const t = await drawn({ sport: 'football', count: 4 })
  await start(t)
  const draw = await add('owner', t, t.entries[0], t.entries[1])
  const shootout = await add('owner', t, t.entries[2], t.entries[3])
  const goals = async (id, a, b, pa = null, pb = null) => asActor(ctx, 'counter', 'select update_football_result($1,$2,$3,$4,$5,$6)', [id, a, b, pa, pb, (await row(id)).score_revision])
  await goals(draw, 1, 1)
  assert.deepEqual([(await row(draw)).status, (await row(draw)).winner_entry_id], ['finished', null])
  await goals(shootout, 2, 2, 4, 5)
  assert.equal((await row(shootout)).winner_entry_id, t.entries[3])
  // In the bracket a level score still needs a shootout.
  const first = (await bracketRows(t.id))[0]
  await assert.rejects(goals(first.id, 1, 1), /Penalty shootout result required/)
})

test('a redraw keeps consolation matches whose players are still approved; their results do not lock it', async () => {
  const t = await drawn({ count: 6 })
  const keep = await add('owner', t, t.entries[0], t.entries[1], 'Keep')
  const gone = await add('owner', t, t.entries[2], t.entries[5])
  const court = (await ctx.db.query("insert into courts(tournament_id,name) values ($1,'Court 1') returning id", [t.id])).rows[0].id
  await asActor(ctx, 'owner', 'select set_match_schedule($1,$2,$3,$4,$5,true)', [keep, court, '2026-12-10T10:00:00Z', 'fixed', 1])
  await ctx.db.query("update entries set status='rejected' where id=$1", [t.entries[5]])
  await asActor(ctx, 'owner', "select rebuild_bracket($1,'auto-random')", [t.id])
  assert.equal((await row(keep)).label, 'Keep')
  assert.equal(await row(gone), undefined)
  assert.equal((await ctx.db.query('select count(*)::int n from match_schedule where match_id=$1', [keep])).rows[0].n, 1)
  // The bracket snapshot holds the bracket only.
  const snapshot = (await ctx.db.query('select snapshot from bracket_versions where tournament_id=$1 order by created_at desc limit 1', [t.id])).rows[0].snapshot
  assert.ok(snapshot.matches.length > 0)
  assert.ok(snapshot.matches.every(m => m.stage !== 'consolation'))

  // A played consolation match does not lock a redraw of an unplayed bracket.
  await start(t)
  await save('owner', keep)
  await asActor(ctx, 'owner', "select generate_bracket($1,'auto-random')", [t.id])
  assert.equal((await row(keep)).status, 'finished')
  // A bracket result does.
  const first = (await bracketRows(t.id)).find(m => m.side_a_entry_id && m.side_b_entry_id)
  await save('owner', first.id)
  await assert.rejects(asActor(ctx, 'owner', "select generate_bracket($1,'auto-random')", [t.id]), /bracketResultsLocked/)

  // Round robin and groups regenerate the same way.
  const rr = await drawn({ count: 4, format: 'round_robin' })
  const rrKeep = await add('owner', rr, rr.entries[0], rr.entries[1])
  await asActor(ctx, 'owner', 'select generate_round_robin($1)', [rr.id])
  assert.ok(await row(rrKeep))
  const g = await fixture(ctx, { status: 'registration_closed', format: 'groups_playoff', count: 8 })
  await asActor(ctx, 'owner', 'select generate_groups($1,2)', [g.id])
  const gKeep = await add('owner', g, g.entries[0], g.entries[1])
  await asActor(ctx, 'owner', 'select generate_groups($1,2)', [g.id])
  assert.ok(await row(gKeep))
  assert.equal((await ctx.db.query('select tournament_roster_stale($1) s', [g.id])).rows[0].s, false)
})

test('schedule: a consolation match takes a court and a time, publishes and sends reminders', async () => {
  const t = await drawn({ count: 4 })
  await start(t)
  const extra = await add('owner', t, t.entries[0], t.entries[3])
  const court = (await ctx.db.query("insert into courts(tournament_id,name) values ($1,'Court 1') returning id", [t.id])).rows[0].id
  const soon = new Date(Date.now() + 20 * 60_000).toISOString()
  await asActor(ctx, 'owner', 'select set_match_schedule($1,$2,$3,$4,$5,true)', [extra, court, soon, 'fixed', 1])
  // A bracket match of the same player at the same time is a conflict.
  const busy = (await bracketRows(t.id)).find(m => [m.side_a_entry_id, m.side_b_entry_id].includes(t.entries[0]))
  const conflicts = (await asActor(ctx, 'owner', 'select check_match_schedule($1,$2,$3,$4,$5) c', [busy.id, null, soon, 'fixed', null])).rows[0].c
  assert.ok(conflicts.some(c => c.kind === 'participant_busy' && c.match_id === extra))
  await asActor(ctx, 'owner', 'select publish_schedule($1)', [t.id])
  await ctx.db.query("delete from notification_outbox where tournament_id=$1", [t.id])
  await ctx.db.query('select enqueue_match_reminders()')
  const reminders = (await ctx.db.query("select match_id from notification_outbox where tournament_id=$1 and kind='match_reminder'", [t.id])).rows
  assert.deepEqual(reminders.map(r => r.match_id), [extra, extra])
})

test('the migration applies again without touching consolation matches', async () => {
  const t = await drawn()
  const id = await add('owner', t, t.entries[0], t.entries[1], 'Again')
  await reapplyForwardMigrations(ctx)
  const m = await row(id)
  assert.deepEqual([m.stage, m.label, m.status], ['consolation', 'Again', 'ready'])
  assert.equal((await ctx.db.query(`select count(*)::int n from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'match_stage' and e.enumlabel = 'consolation'`)).rows[0].n, 1)
})
