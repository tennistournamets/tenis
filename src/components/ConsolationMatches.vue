<script setup>
// Consolation matches under the bracket (or stage): extra matches the
// organizer adds outside it. Cards as on the board, with the caption above;
// organizers add one here and delete one that has not started. The public
// page shows the block only when there are matches.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BracketMatchCard from './BracketMatchCard.vue'
import { consolationDeletable, consolationTitle } from '../lib/consolation'
import { matchSideLabel } from '../lib/entryDisplay'

const props = defineProps({
  matches: { type: Array, default: () => [] },
  setsByMatch: { type: Object, default: () => ({}) },
  entriesMap: { type: Object, default: () => ({}) },
  liveScoresByMatch: { type: Object, default: () => ({}) },
  // Owner and editor: the add button and deleting unplayed matches.
  canManage: { type: Boolean, default: false },
  canAdd: { type: Boolean, default: false },
  canLiveScore: { type: Boolean, default: false },
  canStream: { type: Boolean, default: false },
  canSchedule: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
})

const emit = defineEmits(['add', 'delete', 'view-live', 'edit-stream', 'edit-schedule'])
const { t } = useI18n()
const titleId = useId()

const teams = match => `${matchSideLabel(match, 'a', props.entriesMap, t('bracket.tbd'))} — ${matchSideLabel(match, 'b', props.entriesMap, t('bracket.tbd'))}`
const deletable = match => props.canManage && consolationDeletable(match, {
  sets: props.setsByMatch[match.id] || [],
  live: props.liveScoresByMatch[match.id] || null,
})
const showHint = computed(() => props.canAdd && !props.matches.length)
</script>

<template>
  <section class="card stack stack--sm mt-4 consolation" :aria-labelledby="titleId" data-testid="consolation-matches">
    <div class="consolation__head">
      <div class="consolation__titles">
        <h2 :id="titleId" class="section-title">{{ t('consolation.title') }}</h2>
        <p v-if="matches.length" class="muted consolation__note">{{ t('consolation.outside') }}</p>
      </div>
      <button v-if="canAdd" class="btn btn--outline btn--sm" type="button" :disabled="busy" @click="emit('add')">
        <span aria-hidden="true">+</span> {{ t('consolation.add') }}
      </button>
    </div>
    <p v-if="showHint" class="muted consolation__hint">{{ t('consolation.hint') }}</p>
    <ul v-if="matches.length" class="consolation__grid">
      <li v-for="match in matches" :key="match.id" class="consolation__item">
        <div class="consolation__caption">
          <span class="consolation__label" :title="consolationTitle(match, t)">{{ consolationTitle(match, t) }}</span>
          <button
            v-if="deletable(match)"
            class="btn btn--ghost btn--sm consolation__delete"
            type="button"
            :disabled="busy"
            :aria-label="t('consolation.deleteAria', { teams: teams(match) })"
            @click="emit('delete', match)"
          >{{ t('consolation.delete') }}</button>
        </div>
        <BracketMatchCard
          :match="match"
          :sets-by-match="setsByMatch"
          :entries-map="entriesMap"
          :live-score="liveScoresByMatch[match.id] || null"
          :can-live-score="canLiveScore"
          :can-stream="canStream"
          :can-schedule="canSchedule"
          @view-live="emit('view-live', $event)"
          @edit-stream="emit('edit-stream', $event)"
          @edit-schedule="emit('edit-schedule', $event)"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.consolation__head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-2); }
.consolation__titles { display: grid; gap: 2px; min-width: 0; }
.consolation__note, .consolation__hint { margin: 0; font-size: 0.875rem; line-height: 1.45; }
.consolation__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
/* minmax(0, 1fr): a long one-line caption does not widen the column past its cell. */
.consolation__item { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; align-content: start; min-width: 0; }
.consolation__caption { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: 36px; }
/* One line whatever the caption (up to 60 characters): the cards of a row start level; the full text is in title. */
.consolation__label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.consolation__delete { flex: none; }
</style>
