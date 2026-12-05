<script setup>
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BracketBoard from './BracketBoard.vue'
import { useNarrowLayout } from '../lib/useNarrowLayout'
import { onTabKeydown } from '../lib/tabNavigation'

const props = defineProps({
  matches: { type: Array, default: () => [] },
  setsByMatch: { type: Object, default: () => ({}) },
  entriesMap: { type: Object, default: () => ({}) },
  liveScoresByMatch: { type: Object, default: () => ({}) },
  canLiveScore: { type: Boolean, default: false },
  // Organizers attach a YouTube broadcast link (owner, editor, counter).
  canStream: { type: Boolean, default: false },
  // Managers assign a court and time from the card.
  canSchedule: { type: Boolean, default: false },
  // Manual draw: players are rearranged in the first upper-bracket round only.
  editableSlots: { type: Boolean, default: false },
  // format_config.double_gf_reset: a second final if the lower-bracket finalist wins the first.
  finalReset: { type: Boolean, default: false },
})
const emit = defineEmits(['view-live', 'swap-slots', 'edit-stream', 'edit-schedule'])
const { t } = useI18n()
const isNarrowLayout = useNarrowLayout()
const activeStage = ref('winners')
const boardId = useId()

const winners = computed(() => props.matches.filter((m) => m.stage === 'winners'))
const losers = computed(() => props.matches.filter((m) => m.stage === 'losers'))
const grandFinal = computed(() => props.matches
  .filter((m) => m.stage === 'grand_final')
  .sort((a, b) => a.round_number - b.round_number || a.match_number - b.match_number))
// The first final links to the second one (it is created only when needed);
// shown side by side, "Final" then "Final 2", not as a two-round tree.
const grandFinalBoard = computed(() => grandFinal.value.map((m) => (m.next_match_id ? { ...m, next_match_id: null, next_slot: null } : m)))
// The second final before it exists: 'pending' until the first final is
// decided, 'not-needed' once the upper-bracket finalist has won it.
const resetNote = computed(() => {
  const first = grandFinal.value.find((m) => m.round_number === 1)
  if (!props.finalReset || !first || grandFinal.value.some((m) => m.round_number > 1)) return null
  const upperWon = first.status === 'finished' && first.winner_entry_id && first.winner_entry_id === first.side_a_entry_id
  return upperWon ? 'not-needed' : 'pending'
})
// A slot no match feeds any more (its feeder was a BYE or was dropped) will
// stay empty: the entrant there gets a free pass, so show it as a BYE.
const byeSlots = computed(() => {
  const fed = new Set(props.matches.flatMap((m) => [
    m.next_match_id ? `${m.next_match_id}:${m.next_slot}` : null,
    m.loser_next_match_id ? `${m.loser_next_match_id}:${m.loser_next_slot}` : null,
  ]).filter(Boolean))
  const out = {}
  for (const m of props.matches) {
    if (m.stage === 'winners' && m.round_number === 1) continue
    for (const [side, slot, entry] of [['a', 'A', m.side_a_entry_id], ['b', 'B', m.side_b_entry_id]]) {
      if (!entry && !fed.has(`${m.id}:${slot}`)) (out[m.id] ||= []).push(side)
    }
  }
  return out
})
const panels = computed(() => [
  { key: 'winners', label: t('admin.winnersBracket'), count: winners.value.length },
  { key: 'losers', label: t('admin.losersBracket'), count: losers.value.length },
  { key: 'grand_final', label: t('admin.grandFinal'), count: grandFinal.value.length },
].filter((panel) => panel.count))

watch(panels, (next) => {
  if (!next.some((panel) => panel.key === activeStage.value)) activeStage.value = next[0]?.key || 'winners'
}, { immediate: true })
</script>

<template>
  <div class="de-board">
    <div v-if="isNarrowLayout" class="de-tabs" role="tablist" aria-orientation="vertical" :aria-label="t('mobile.stageFilter')" @keydown="onTabKeydown">
      <button
        v-for="panel in panels"
        :id="`${boardId}-tab-${panel.key}`"
        :key="panel.key"
        type="button"
        role="tab"
        :aria-selected="activeStage === panel.key"
        :aria-controls="`${boardId}-panel-${panel.key}`"
        :tabindex="activeStage === panel.key ? 0 : -1"
        :class="{ active: activeStage === panel.key }"
        @click="activeStage = panel.key"
      >
        <span>{{ panel.label }}</span><b>{{ panel.count }}</b>
      </button>
    </div>

    <section v-show="!isNarrowLayout || activeStage === 'winners'" :id="`${boardId}-panel-winners`" class="de-panel" :role="isNarrowLayout ? 'tabpanel' : undefined" :aria-labelledby="`${boardId}-${isNarrowLayout ? 'tab' : 'heading'}-winners`">
      <header class="de-panel__head">
        <h3 :id="`${boardId}-heading-winners`" class="de-panel__title">{{ t('admin.winnersBracket') }}</h3>
      </header>
      <div class="de-panel__canvas">
        <BracketBoard
          :bye-slots="byeSlots"
          :matches="winners"
          :sets-by-match="setsByMatch"
          :entries-map="entriesMap"
          :live-scores-by-match="liveScoresByMatch"
          :can-live-score="canLiveScore"
          :can-stream="canStream"
          :can-schedule="canSchedule"
          @edit-stream="emit('edit-stream', $event)"
          @edit-schedule="emit('edit-schedule', $event)"
          :editable-slots="editableSlots"
          @swap-slots="emit('swap-slots', $event)"
          @view-live="emit('view-live', $event)"
        />
      </div>
    </section>

    <section v-if="losers.length" v-show="!isNarrowLayout || activeStage === 'losers'" :id="`${boardId}-panel-losers`" class="de-panel" :role="isNarrowLayout ? 'tabpanel' : undefined" :aria-labelledby="`${boardId}-${isNarrowLayout ? 'tab' : 'heading'}-losers`">
      <header class="de-panel__head">
        <h3 :id="`${boardId}-heading-losers`" class="de-panel__title">{{ t('admin.losersBracket') }}</h3>
      </header>
      <div class="de-panel__canvas">
        <BracketBoard
          :bye-slots="byeSlots"
          :matches="losers"
          :sets-by-match="setsByMatch"
          :entries-map="entriesMap"
          :live-scores-by-match="liveScoresByMatch"
          :can-live-score="canLiveScore"
          :can-stream="canStream"
          :can-schedule="canSchedule"
          @edit-stream="emit('edit-stream', $event)"
          @edit-schedule="emit('edit-schedule', $event)"
          @view-live="emit('view-live', $event)"
        />
      </div>
    </section>

    <section v-if="grandFinal.length" v-show="!isNarrowLayout || activeStage === 'grand_final'" :id="`${boardId}-panel-grand_final`" class="de-panel de-panel--gf" :role="isNarrowLayout ? 'tabpanel' : undefined" :aria-labelledby="`${boardId}-${isNarrowLayout ? 'tab' : 'heading'}-grand_final`">
      <header class="de-panel__head">
        <h3 :id="`${boardId}-heading-grand_final`" class="de-panel__title">{{ t('admin.grandFinal') }}</h3>
      </header>
      <div class="de-panel__canvas">
        <BracketBoard
          :bye-slots="byeSlots"
          :matches="grandFinalBoard"
          :sets-by-match="setsByMatch"
          :entries-map="entriesMap"
          :live-scores-by-match="liveScoresByMatch"
          :can-live-score="canLiveScore"
          :can-stream="canStream"
          :can-schedule="canSchedule"
          @edit-stream="emit('edit-stream', $event)"
          @edit-schedule="emit('edit-schedule', $event)"
          @view-live="emit('view-live', $event)"
        />
      </div>
      <p v-if="resetNote" class="de-reset" :class="{ 'de-reset--off': resetNote === 'not-needed' }">
        <span class="de-reset__title">{{ t('admin.finalResetIfNeeded') }}</span>
        <span class="de-reset__text">{{ t(resetNote === 'not-needed' ? 'admin.finalResetNotNeeded' : 'admin.finalResetPending') }}</span>
      </p>
    </section>
  </div>
</template>

<style scoped>
.de-board {
  display: flex;
  flex-direction: column;
  gap: var(--space-4, 16px);
}

.de-panel {
  position: relative;
  border: 1px solid var(--border);
  border-radius: var(--radius, 16px);
  background: var(--surface);
  overflow: hidden;
}

.de-tabs { display: grid; gap: 6px; padding: 5px; border: 1px solid var(--border); border-radius: 16px; background: var(--surface-row); }
.de-tabs button { min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border: 0; border-radius: 11px; color: var(--text-muted); background: transparent; font: inherit; font-size: .84rem; font-weight: 700; text-align: left; }
.de-tabs button.active { color: var(--text); background: var(--surface); box-shadow: 0 3px 12px rgb(15 23 42 / 8%); }
.de-tabs b { min-width: 25px; height: 25px; display: grid; place-items: center; border-radius: 8px; color: var(--primary); background: var(--primary-muted); font-size: .75rem; }

.de-panel__head {
  display: flex;
  align-items: center;
  padding: var(--space-3, 12px) var(--space-4, 16px);
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}

.de-panel__title {
  margin: 0;
  font-size: 1rem;
}

.de-panel__canvas :deep(.infinite-canvas) {
  border-radius: 0;
  min-height: 380px;
  background-color: var(--surface-row);
}

.de-panel--gf .de-panel__canvas :deep(.infinite-canvas) {
  min-height: 240px;
}

/* "Final" and "Final 2" side by side: captions on one line, cards aligned at the top,
   whatever lines (schedule, sets) one card has and the other has not. */
.de-panel--gf .de-panel__canvas :deep(.bracket-columns) {
  align-items: flex-start;
}

/* Phones: one panel at a time under the tabs, so the upper and lower brackets get
   most of the screen. After the base rules: same specificity, so order decides
   (the final keeps its 240px through the more specific rule above). */
@media (max-width: 720px) {
  .de-panel__head { display: none; }
  .de-panel__canvas :deep(.infinite-canvas) { min-height: min(62vh, 520px); }
}

/* The second final "if necessary", before it is played: a dashed note, struck through when not needed. */
.de-reset {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin: 0;
  padding: var(--space-3, 12px) var(--space-4, 16px);
  border-top: 1px dashed var(--border);
  color: var(--text-muted);
  font-size: .85rem;
}

.de-reset__title {
  color: var(--text);
  font-weight: 700;
}

.de-reset--off .de-reset__title {
  color: var(--text-muted);
  text-decoration: line-through;
}
</style>
