import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawSize, drawSummary, tennisSeedCount } from '../src/lib/drawSeeding.js'
import { effectiveDrawMode, localDrawMode, readDrawMode, writeDrawMode } from '../src/lib/drawModePreference.js'
import { drawSeedingMessages } from '../src/i18n/drawSeeding.js'
import { readFileSync } from 'node:fs'

test('seeds by draw size follow the ITF/LTS table', () => {
  assert.deepEqual([2, 4, 8, 16, 32, 64].map(tennisSeedCount), [2, 2, 2, 4, 8, 16])
  assert.deepEqual([2, 3, 5, 11, 16, 17].map(drawSize), [2, 4, 8, 16, 16, 32])
})

test('summary: 11 entries in 16 lines', () => {
  assert.deepEqual(drawSummary('seeded', 11), { size: 16, byes: 5, seeds: 4, byesToSeeds: 4, byesByLot: 1, unseeded: 7 })
  assert.deepEqual(drawSummary('manual', 11), { size: 16, byes: 5, seeds: 0, byesToSeeds: 0, byesByLot: 5, unseeded: 11 })
  assert.deepEqual(drawSummary('seeded', 6), { size: 8, byes: 2, seeds: 2, byesToSeeds: 2, byesByLot: 0, unseeded: 4 })
  assert.deepEqual(drawSummary('seeded', 2), { size: 2, byes: 0, seeds: 2, byesToSeeds: 0, byesByLot: 0, unseeded: 0 })
  assert.equal(drawSummary('seeded', 24).seeds, 8)
})

test('the seeded mode is remembered per tournament like the others', () => {
  const store = new Map()
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  writeDrawMode('t1', 'seeded', storage)
  assert.equal(readDrawMode('t1', storage), 'seeded')
  writeDrawMode('t1', 'bogus', storage)
  assert.equal(readDrawMode('t1', storage), 'seeded')
  assert.equal(readDrawMode('t2', storage), 'auto-random')
})

test('the select shows the pick on this device, else the mode of the last draw, else random', () => {
  const store = new Map()
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  // A clean profile (another device, a co-organizer): nothing picked here.
  assert.equal(localDrawMode('t1', storage), null)
  assert.equal(effectiveDrawMode(localDrawMode('t1', storage), { draw_mode: 'manual' }), 'manual')
  assert.equal(effectiveDrawMode(localDrawMode('t1', storage), { draw_mode: 'seeded', double_gf_reset: true }), 'seeded')
  // Never drawn, or drawn before the mode was kept: random, as before.
  for (const config of [null, undefined, {}, { draw_mode: 'bogus' }]) assert.equal(effectiveDrawMode(null, config), 'auto-random')
  // A pick on this device wins over the stored mode.
  writeDrawMode('t1', 'seeded', storage)
  assert.equal(effectiveDrawMode(localDrawMode('t1', storage), { draw_mode: 'manual' }), 'seeded')
  assert.equal(effectiveDrawMode('bogus', { draw_mode: 'manual' }), 'manual')
  // Broken storage reads as no pick.
  const broken = { getItem() { throw new Error('blocked') } }
  assert.equal(localDrawMode('t1', broken), null)
  assert.equal(effectiveDrawMode(localDrawMode('t1', broken), { draw_mode: 'manual' }), 'manual')
})

test('the admin page remembers only a pick, not the mode it read from the tournament', () => {
  const src = readFileSync(new URL('../src/views/AdminTournamentView.vue', import.meta.url), 'utf8')
  assert.match(src, /effectiveDrawMode\(drawModeChoice\.value, tournament\.value\?\.format_config\)/)
  assert.doesNotMatch(src, /watch\(drawMode, /, 'no write on every change of the shown mode')
  assert.match(src, /set: mode => \{\s*drawModeChoice\.value = mode\s*writeDrawMode\(props\.id, mode\)/)
})

test('draw texts exist in RU, EN, LT and LV', () => {
  const keys = o => Object.keys(o).sort()
  assert.deepEqual(keys(drawSeedingMessages.en), keys(drawSeedingMessages.ru))
  assert.deepEqual(keys(drawSeedingMessages.lt), keys(drawSeedingMessages.ru))
  assert.deepEqual(keys(drawSeedingMessages.lv), keys(drawSeedingMessages.ru))
  const source = readFileSync(new URL('../src/i18n/messages.js', import.meta.url), 'utf8')
  for (const key of ['drawSeeded', 'drawSeededHint', 'generateSeeded', 'rebuildSeeded']) {
    assert.equal(source.match(new RegExp(`^      ${key}: '`, 'gm'))?.length, 4, `admin.${key} in each locale`)
  }
})

test('one BYE has its own wording in every locale', () => {
  for (const lang of ['ru', 'en', 'lt', 'lv']) {
    assert.ok(drawSeedingMessages[lang].byesSeededOne && drawSeedingMessages[lang].byesStrictOne, lang)
    assert.ok(!/\{/.test(drawSeedingMessages[lang].byesSeededOne), 'no placeholders left')
  }
})
