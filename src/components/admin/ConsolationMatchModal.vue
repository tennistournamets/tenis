<script setup>
// "+ Add match" of the consolation block: two participants (players already
// out first, marked by their group) and an optional caption, saved with
// add_consolation_match.
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppModal from '../AppModal.vue'
import { CONSOLATION_LABEL_MAX, consolationCandidates, normalizeConsolationLabel } from '../../lib/consolation'
import { entryDisplayNames } from '../../lib/entryDisplay'
import { errorMessage } from '../../lib/errorMessages'
import { confirmDiscard } from '../../lib/unsavedChanges'
import { supabase } from '../../lib/supabase'

const props = defineProps({
  tournament: { type: Object, required: true },
  matches: { type: Array, default: () => [] },
  entries: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'saved'])
const { t } = useI18n()

const sideA = ref('')
const sideB = ref('')
const label = ref('')
const saving = ref(false)
const errorText = ref('')

// The name the bracket shows ("Anna / Boris" for a pair).
const nameOf = entry => entryDisplayNames(entry).join(' / ') || entry?.display_name || ''
const candidates = computed(() => consolationCandidates({
  format: props.tournament.format, matches: props.matches, entries: props.entries, label: nameOf,
}))
const dirty = computed(() => Boolean(sideA.value || sideB.value || label.value.trim()))
const caption = computed(() => normalizeConsolationLabel(label.value))
const valid = computed(() => Boolean(sideA.value && sideB.value && sideA.value !== sideB.value && caption.value.length <= CONSOLATION_LABEL_MAX))
watch([sideA, sideB, label], () => { if (!saving.value) errorText.value = '' })

async function close() {
  if (!(await confirmDiscard(t, dirty.value, saving.value))) return
  emit('close')
}

async function submit() {
  if (saving.value) return
  if (sideA.value && sideA.value === sideB.value) { errorText.value = t('consolation.errors.sameEntry'); return }
  if (!valid.value) { errorText.value = t('consolation.errors.sidesRequired'); return }
  saving.value = true
  errorText.value = ''
  try {
    const { error } = await supabase.rpc('add_consolation_match', {
      p_tournament_id: props.tournament.id,
      p_side_a_entry_id: sideA.value,
      p_side_b_entry_id: sideB.value,
      p_label: caption.value || null,
    })
    if (error) { errorText.value = errorMessage(error, t); return }
    emit('saved')
    emit('close')
  } catch (error) {
    errorText.value = errorMessage(error, t)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppModal :label="t('consolation.addTitle')" @close="close">
    <form class="modal-dialog consolation-modal" novalidate @submit.prevent="submit">
      <div class="modal-dialog__head">
        <div>
          <h2>{{ t('consolation.addTitle') }}</h2>
          <p class="muted consolation-modal__note">{{ t('consolation.outside') }}</p>
        </div>
        <button class="modal-close" type="button" :aria-label="t('actions.close')" @click="close">×</button>
      </div>

      <div v-for="side in ['a', 'b']" :key="side" class="form-field">
        <label :for="`consolation-side-${side}`">{{ t(side === 'a' ? 'consolation.sideA' : 'consolation.sideB') }}</label>
        <select
          :id="`consolation-side-${side}`"
          class="input"
          :value="side === 'a' ? sideA : sideB"
          :disabled="saving"
          @change="side === 'a' ? (sideA = $event.target.value) : (sideB = $event.target.value)"
        >
          <option value="" disabled>{{ t('consolation.choose') }}</option>
          <optgroup v-if="candidates.eliminated.length" :label="t('consolation.eliminated')">
            <option
              v-for="entry in candidates.eliminated"
              :key="entry.id"
              :value="entry.id"
              :disabled="entry.id === (side === 'a' ? sideB : sideA)"
            >{{ nameOf(entry) }}</option>
          </optgroup>
          <optgroup v-if="candidates.eliminated.length" :label="t('consolation.others')">
            <option
              v-for="entry in candidates.others"
              :key="entry.id"
              :value="entry.id"
              :disabled="entry.id === (side === 'a' ? sideB : sideA)"
            >{{ nameOf(entry) }}</option>
          </optgroup>
          <!-- Nobody is out yet (an all-play-all, an early round): one plain list. -->
          <template v-else>
            <option
              v-for="entry in candidates.others"
              :key="entry.id"
              :value="entry.id"
              :disabled="entry.id === (side === 'a' ? sideB : sideA)"
            >{{ nameOf(entry) }}</option>
          </template>
        </select>
      </div>

      <div class="form-field">
        <label for="consolation-label">{{ t('consolation.label') }}</label>
        <input
          id="consolation-label"
          v-model="label"
          class="input"
          type="text"
          autocomplete="off"
          :maxlength="CONSOLATION_LABEL_MAX"
          :placeholder="t('consolation.labelPlaceholder')"
          :disabled="saving"
          aria-describedby="consolation-label-hint"
        />
        <p id="consolation-label-hint" class="muted consolation-modal__hint">{{ t('consolation.labelHint') }}</p>
      </div>

      <p v-if="errorText" class="error-text" role="alert">{{ errorText }}</p>

      <footer class="consolation-modal__actions">
        <button class="btn btn--ghost" type="button" :disabled="saving" @click="close">{{ t('actions.cancel') }}</button>
        <button class="btn btn--primary" type="submit" :disabled="saving || !valid">{{ t('consolation.submit') }}</button>
      </footer>
    </form>
  </AppModal>
</template>

<style scoped>
.consolation-modal { gap: var(--space-3); }
.consolation-modal__note { margin: 2px 0 0; font-size: 0.875rem; }
.consolation-modal__hint { margin: 6px 0 0; font-size: 0.8125rem; line-height: 1.45; }
.consolation-modal__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-2); }
</style>
