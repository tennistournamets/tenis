<script setup>
import { computed, inject, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { scheduleSummary } from '../lib/schedule'

import { entryDisplayNames } from '../lib/entryDisplay'
import { isByeMatch } from '../lib/bracketDisplay'
import { formatSetScore } from '../lib/tennisRules'
import { pointLabel, scoreLine } from '../lib/useTennisScoring'
import MatchStreamLink from './MatchStreamLink.vue'
import { matchStreamUrl } from '../lib/matchStream'

const props = defineProps({
  // Sides that no match feeds any more (double elimination): shown as a BYE, not "waiting".
  byeSides: { type: Array, default: () => [] },
  match: {
    type: Object,
    required: true,
  },
  setsByMatch: {
    type: Object,
    default: () => ({}),
  },
  entriesMap: {
    type: Object,
    default: () => ({}),
  },
  editableSlots: {
    type: Boolean,
    default: false,
  },
  liveScore: {
    type: Object,
    default: null,
  },
  canLiveScore: {
    type: Boolean,
    default: false,
  },
  selectedSlotKey: { type: String, default: '' },
  // Organizers attach a YouTube broadcast link (owner, editor, counter).
  canStream: { type: Boolean, default: false },
  // Managers assign a court and time (the schedule tab's modal).
  canSchedule: { type: Boolean, default: false },
})

const emit = defineEmits(['swap-slots', 'view-live', 'select-slot', 'edit-stream', 'edit-schedule'])

const { t, locale } = useI18n()

// Provided by the tournament views: published rows for spectators, the draft for organizers.
const scheduleView = inject('matchScheduleView', null)
const scheduleLine = computed(() => {
  const view = scheduleView?.value
  const row = view?.byMatch?.[props.match.id]
  return row ? scheduleSummary(row, { courtsById: view.courtsById, t, locale: locale.value, timeZone: view.timeZone }) : ''
})
const scheduleIsDraft = computed(() => Boolean(scheduleView?.value?.draftIds?.has(props.match.id)))

// Seed numbers (entry id → number) provided by the tournament views; empty when the
// draw is not seeded. While any are shown every row keeps the column, so names line up.
const seedNumbers = inject('bracketSeedNumbers', null)
const showSeeds = computed(() => Boolean(seedNumbers?.value?.size))
const seedOf = entryId => (entryId && seedNumbers?.value?.get(entryId)) || null

const dragOverKey = ref(null)

function memberLines(entryId, side) {
  if (!entryId) {
    return [t(isByeMatch(props.match) || (side && props.byeSides.includes(side)) ? 'bracket.bye' : 'bracket.tbd')]
  }
  const names = entryDisplayNames(props.entriesMap[entryId])
  return names.length ? names : [t('bracket.tbd')]
}

function isStacked(entryId) {
  return memberLines(entryId).length >= 2
}

function setSummary(matchId) {
  const sets = [...(props.setsByMatch[matchId] || [])].sort((a, b) => a.set_index - b.set_index)
  if (!sets.length) {
    return '—'
  }
  return sets.map(formatSetScore).join(' · ')
}

// One saved set reads as "Set 1: 0:1" (games in that set), several as
// "By sets: 6:4 · 3:6" — never "Sets: 0:1", which looks like sets won.
function setsLabel(matchId) {
  const sets = props.setsByMatch[matchId] || []
  return sets.length === 1 ? t('bracket.setOne', { n: sets[0].set_index || 1 }) : t('bracket.bySets')
}

const matchFinished = () => props.match.status === 'finished'
// A BYE is "finished" only by its free pass: its players can still be moved.
const slotLocked = () => matchFinished() && !isByeMatch(props.match)
const hasLiveScore = () => props.liveScore?.status === 'active'
const canScoreMatch = () =>
  props.canLiveScore
  && !matchFinished()
  && Boolean(props.match.side_a_entry_id)
  && Boolean(props.match.side_b_entry_id)

// The stream icon sits beside the score icon, finished matches included
// (a recording link can be added after the match).
const canEditStream = () =>
  props.canStream
  && Boolean(props.match.side_a_entry_id)
  && Boolean(props.match.side_b_entry_id)
const hasStream = () => Boolean(matchStreamUrl(props.match))
// A formed pair that is still to be played: a finished or live match keeps its slot.
const canEditSchedule = () =>
  props.canSchedule
  && !matchFinished()
  && !hasLiveScore()
  && Boolean(props.match.side_a_entry_id)
  && Boolean(props.match.side_b_entry_id)

function rowKey(side) {
  return `${props.match.id}-${side}`
}

function onDragStart(event, side, entryId) {
  if (!props.editableSlots || slotLocked() || !entryId) {
    event.preventDefault()
    return
  }
  event.dataTransfer.setData(
    'application/json',
    JSON.stringify({ matchId: props.match.id, side }),
  )
  event.dataTransfer.effectAllowed = 'move'
  try {
    event.dataTransfer.setDragImage(event.currentTarget, event.currentTarget.offsetWidth / 2, 16)
  } catch {
    /* ignore */
  }
}

function onDragEnd() {
  dragOverKey.value = null
}

function onDragOver(event, side) {
  if (!props.editableSlots || slotLocked()) {
    return
  }
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  dragOverKey.value = rowKey(side)
}

function onDragLeave(event, side) {
  if (event.currentTarget.contains(event.relatedTarget)) {
    return
  }
  if (dragOverKey.value === rowKey(side)) {
    dragOverKey.value = null
  }
}

function onDrop(event, toSide) {
  dragOverKey.value = null
  if (!props.editableSlots || slotLocked()) {
    return
  }
  event.preventDefault()
  let payload
  try {
    payload = JSON.parse(event.dataTransfer.getData('application/json') || '{}')
  } catch {
    return
  }
  if (!payload.matchId || !payload.side) {
    return
  }
  const fromSide = payload.side
  const fromMatchId = payload.matchId
  if (fromMatchId === props.match.id && fromSide === toSide) {
    return
  }
  emit('swap-slots', {
    fromMatchId,
    fromSide,
    toMatchId: props.match.id,
    toSide,
  })
}

function rowClass(side, entryId, winner) {
  const k = rowKey(side)
  return {
    'match-card__row--winner': Boolean(entryId) && winner,
    'match-card__row--slot-editable': props.editableSlots && !slotLocked(),
    'match-card__row--drag-over': dragOverKey.value === k && props.editableSlots && !slotLocked(),
    'match-card__row--draggable': props.editableSlots && !slotLocked() && Boolean(entryId),
    'match-card__row--stacked': isStacked(entryId),
    'match-card__row--selected': props.selectedSlotKey === k,
  }
}

function selectSlot(event, side) {
  if (!props.editableSlots || slotLocked()) return
  event.preventDefault()
  emit('select-slot', { matchId: props.match.id, side })
}
</script>

<template>
  <article class="match-card" :class="{ 'match-card--live': hasLiveScore() }" :data-match-id="match.id">
    <div v-if="canScoreMatch() || canEditStream() || canEditSchedule()" class="match-card__meta match-card__meta--top">
      <button
        v-if="canEditSchedule()"
        class="match-card__score-btn"
        :class="{ 'match-card__schedule-btn--set': scheduleLine }"
        type="button"
        :aria-label="`${t(scheduleLine ? 'schedule.change' : 'schedule.assign')}: ${memberLines(match.side_a_entry_id).join(' / ')} — ${memberLines(match.side_b_entry_id).join(' / ')}`"
        :title="t(scheduleLine ? 'schedule.change' : 'schedule.assign')"
        @click="emit('edit-schedule', match)"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </button>
      <button
        v-if="canEditStream()"
        class="match-card__score-btn match-card__stream-btn"
        :class="{ 'match-card__stream-btn--set': hasStream() }"
        type="button"
        :aria-label="t('stream.buttonAria', { teamA: memberLines(match.side_a_entry_id).join(' / '), teamB: memberLines(match.side_b_entry_id).join(' / ') })"
        :title="t('stream.title')"
        @click="emit('edit-stream', match)"
      >
        <svg width="18" height="13" viewBox="0 0 18 13" aria-hidden="true">
          <rect x="0.75" y="0.75" width="16.5" height="11.5" rx="3" :fill="hasStream() ? '#FF0033' : 'none'" :stroke="hasStream() ? '#FF0033' : 'currentColor'" stroke-width="1.5" />
          <path d="M7.2 3.8v5.4L11.7 6.5z" :fill="hasStream() ? '#fff' : 'currentColor'" />
        </svg>
      </button>
      <button
        v-if="canScoreMatch()"
        class="match-card__score-btn"
        type="button"
        :aria-label="`${t('standings.matchScore')}: ${memberLines(match.side_a_entry_id).join(' / ')} — ${memberLines(match.side_b_entry_id).join(' / ')}`"
        @click="emit('view-live', match)"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.5" />
          <line x1="8" y1="3" x2="8" y2="13" />
          <line x1="4.5" y1="6.5" x2="6" y2="6.5" />
          <line x1="4.5" y1="9.5" x2="6" y2="9.5" />
          <line x1="10" y1="6.5" x2="11.5" y2="6.5" />
          <line x1="10" y1="9.5" x2="11.5" y2="9.5" />
        </svg>
      </button>
    </div>
    <div
      class="match-card__row"
      :class="rowClass('a', match.side_a_entry_id, match.winner_entry_id === match.side_a_entry_id)"
      :draggable="editableSlots && !slotLocked() && Boolean(match.side_a_entry_id)"
      :role="editableSlots && !slotLocked() ? 'button' : undefined"
      :tabindex="editableSlots && !slotLocked() ? 0 : undefined"
      :aria-label="editableSlots && !slotLocked() ? t('mobile.selectBracketSlot', { name: memberLines(match.side_a_entry_id, 'a').join(' / ') }) : undefined"
      @dragstart="onDragStart($event, 'a', match.side_a_entry_id)"
      @dragend="onDragEnd"
      @dragover="onDragOver($event, 'a')"
      @dragleave="onDragLeave($event, 'a')"
      @drop="onDrop($event, 'a')"
      @click="selectSlot($event, 'a')"
      @keydown.enter="selectSlot($event, 'a')"
      @keydown.space="selectSlot($event, 'a')"
    >
      <span v-if="showSeeds" class="match-card__seed" :title="seedOf(match.side_a_entry_id) ? t('bracket.seedTitle', { n: seedOf(match.side_a_entry_id) }) : undefined">
        <template v-if="seedOf(match.side_a_entry_id)"><span class="sr-only">{{ t('bracket.seedTitle', { n: seedOf(match.side_a_entry_id) }) }}</span><span aria-hidden="true">{{ seedOf(match.side_a_entry_id) }}</span></template>
      </span>
      <div v-if="isStacked(match.side_a_entry_id)" class="match-card__members">
        <span v-for="(n, i) in memberLines(match.side_a_entry_id, 'a')" :key="`a-${i}`" class="match-card__member">{{ n }}</span>
      </div>
      <span v-else class="match-card__name">{{ memberLines(match.side_a_entry_id, 'a')[0] }}</span>
    </div>
    <div
      class="match-card__row"
      :class="rowClass('b', match.side_b_entry_id, match.winner_entry_id === match.side_b_entry_id)"
      :draggable="editableSlots && !slotLocked() && Boolean(match.side_b_entry_id)"
      :role="editableSlots && !slotLocked() ? 'button' : undefined"
      :tabindex="editableSlots && !slotLocked() ? 0 : undefined"
      :aria-label="editableSlots && !slotLocked() ? t('mobile.selectBracketSlot', { name: memberLines(match.side_b_entry_id, 'b').join(' / ') }) : undefined"
      @dragstart="onDragStart($event, 'b', match.side_b_entry_id)"
      @dragend="onDragEnd"
      @dragover="onDragOver($event, 'b')"
      @dragleave="onDragLeave($event, 'b')"
      @drop="onDrop($event, 'b')"
      @click="selectSlot($event, 'b')"
      @keydown.enter="selectSlot($event, 'b')"
      @keydown.space="selectSlot($event, 'b')"
    >
      <span v-if="showSeeds" class="match-card__seed" :title="seedOf(match.side_b_entry_id) ? t('bracket.seedTitle', { n: seedOf(match.side_b_entry_id) }) : undefined">
        <template v-if="seedOf(match.side_b_entry_id)"><span class="sr-only">{{ t('bracket.seedTitle', { n: seedOf(match.side_b_entry_id) }) }}</span><span aria-hidden="true">{{ seedOf(match.side_b_entry_id) }}</span></template>
      </span>
      <div v-if="isStacked(match.side_b_entry_id)" class="match-card__members">
        <span v-for="(n, i) in memberLines(match.side_b_entry_id, 'b')" :key="`b-${i}`" class="match-card__member">{{ n }}</span>
      </div>
      <span v-else class="match-card__name">{{ memberLines(match.side_b_entry_id, 'b')[0] }}</span>
    </div>
    <div class="match-card__meta">
      <template v-if="(setsByMatch[match.id] || []).length">
        {{ setsLabel(match.id) }}: <span class="match-card__score">{{ setSummary(match.id) }}</span>
        <span v-if="!matchFinished()" class="match-card__unfinished">· {{ t('bracket.unfinished') }}</span>
      </template>
      <template v-else-if="match.side_a_score != null && match.side_b_score != null">
        <span class="match-card__score">
          {{ match.side_a_score }} : {{ match.side_b_score }}
          <template v-if="match.side_a_pens != null && match.side_b_pens != null">
            ({{ match.side_a_pens }}:{{ match.side_b_pens }} {{ t('football.pens') }})
          </template>
        </span>
      </template>
      <template v-else>
        <span class="match-card__score">—</span>
      </template>
      <button
        v-if="hasLiveScore()"
        class="match-card__live"
        type="button"
        @click="emit('view-live', match)"
      >
        <span class="live-dot"></span>
        {{ t('live.live') }}
        <span class="match-card__score">{{ scoreLine(liveScore.state) }}</span>
        <span class="match-card__score">{{ pointLabel(liveScore.state, 'a') }}:{{ pointLabel(liveScore.state, 'b') }}</span>
      </button>
      <MatchStreamLink
        class="match-card__stream"
        :match="match"
        compact
        :label="t('stream.watchAria', { teamA: memberLines(match.side_a_entry_id).join(' / '), teamB: memberLines(match.side_b_entry_id).join(' / ') })"
      />
    </div>
    <div v-if="scheduleLine" class="match-card__meta match-card__schedule">
      <span aria-hidden="true">🕒</span>
      <span class="match-card__schedule-text">{{ scheduleLine }}</span>
      <span v-if="scheduleIsDraft" class="badge badge--warn">{{ t('schedule.draft') }}</span>
    </div>
  </article>
</template>

<style scoped>
.match-card__schedule { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 0.8rem; }
.match-card__schedule-text { overflow-wrap: anywhere; }
.match-card__stream { float: right; margin: -3px 0 -3px 6px; }
.match-card__meta--top { gap: 12px; }
.match-card__stream-btn--set { color: #FF0033; }
.match-card__schedule-btn--set { color: var(--primary); }
/* Seed number before the name: a narrow column, blank for unseeded rows. */
.match-card__seed {
  flex-shrink: 0;
  min-width: 1.125rem;
  margin-right: -2px;
  font-family: var(--font-mono);
  font-size: 0.6875rem;
  font-weight: 600;
  line-height: 1.6;
  color: var(--muted);
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.match-card__row--winner .match-card__seed { color: var(--primary); }
.match-card__unfinished {
  color: var(--muted);
  font-size: 0.75rem;
}
</style>
