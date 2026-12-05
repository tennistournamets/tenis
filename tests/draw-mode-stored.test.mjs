import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createDatabase, asActor, fixture, reapplyForwardMigrations } from './helpers/database.mjs'
import { storedDrawMode, visibleSeedNumbers } from '../src/lib/seedNumbers.js'

let ctx
before(async () => { ctx = await createDatabase() })
after(async () => { await ctx?.db.close() })

const tournamentRow = async id => (await ctx.db.query('select format_config, settings_revision from tournaments where id=$1', [id])).rows[0]

// What the pages get: the snapshot's tournament, entries and matches.
async function pageNumbers(id) {
  const { rows: [{ state }] } = await asActor(ctx, 'owner', 'select get_tournament_sync_state($1) state', [id])
  const numbers = visibleSeedNumbers({
    format: state.tournament.format,
    entries: state.entries,
    matches: state.matches,
    drawMode: storedDrawMode(state.tournament.format_config),
  })
  return { mode: state.tournament.format_config?.draw_mode ?? null, shown: [...numbers.values()].sort((a, b) => a - b) }
}

for (const format of ['single_elimination', 'double_elimination']) {
  test(`${format}: the draw keeps its mode in format_config.draw_mode and the pages number seeds by it`, async () => {
    const t = await fixture(ctx, { status: 'registration_closed', count: 18, format })
    assert.equal((await tournamentRow(t.id)).format_config.draw_mode, undefined, 'nothing before the draw')

    await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [t.id])
    assert.deepEqual(await pageNumbers(t.id), { mode: 'manual', shown: Array.from({ length: 18 }, (_, i) => i + 1) })

    // A redraw goes through rebuild_bracket and records the new mode.
    await asActor(ctx, 'owner', "select rebuild_bracket($1,'seeded')", [t.id])
    assert.deepEqual(await pageNumbers(t.id), { mode: 'seeded', shown: [1, 2, 3, 4, 5, 6, 7, 8] }, '32 lines: eight tennis seeds')

    await asActor(ctx, 'owner', "select rebuild_bracket($1,'auto-random')", [t.id])
    assert.deepEqual(await pageNumbers(t.id), { mode: 'auto-random', shown: [] })
  })
}

test('the other format_config keys stay, and a redraw in the same mode keeps the settings revision', async () => {
  const t = await fixture(ctx, { status: 'registration_closed', count: 6, format: 'double_elimination' })
  await ctx.db.query(`update tournaments set format_config = '{"double_gf_reset": true}' where id=$1`, [t.id])
  await asActor(ctx, 'owner', "select generate_bracket($1,'seeded')", [t.id])
  const first = await tournamentRow(t.id)
  assert.deepEqual(first.format_config, { double_gf_reset: true, draw_mode: 'seeded' })
  await asActor(ctx, 'owner', "select rebuild_bracket($1,'seeded')", [t.id])
  const again = await tournamentRow(t.id)
  assert.equal(again.settings_revision, first.settings_revision, 'same mode: no tournament write')
  assert.deepEqual(again.format_config, first.format_config)
})

test('a refused draw leaves the stored mode alone', async () => {
  const t = await fixture(ctx, { status: 'registration_closed', count: 4 })
  await asActor(ctx, 'owner', "select generate_bracket($1,'manual')", [t.id])
  await assert.rejects(asActor(ctx, 'outsider', "select generate_bracket($1,'seeded')", [t.id]), /Not allowed/)
  await assert.rejects(asActor(ctx, 'owner', "select generate_bracket($1,'seeded',array[gen_random_uuid()])", [t.id]), /Manual order/)
  assert.equal((await tournamentRow(t.id)).format_config.draw_mode, 'manual')
})

test('the migration can be applied again', async () => {
  await reapplyForwardMigrations(ctx)
  const t = await fixture(ctx, { status: 'registration_closed', count: 5 })
  await asActor(ctx, 'owner', "select generate_bracket($1,'seeded')", [t.id])
  assert.equal((await tournamentRow(t.id)).format_config.draw_mode, 'seeded')
})
