<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import type { BankDetails, InvoiceRecipientDto } from 'shared';
import { computed, ref, watch } from 'vue';
import { useConfirmAction } from '../composables/useConfirmAction';
import {
  bankDetailsOf,
  fromRecipientDto,
  toRecipientData,
  type RecipientFormValue,
} from '../utils/recipientForm';
import { errorMessage, requestJson } from '../utils/requestJson';
import BankDetailsFields from './BankDetailsFields.vue';

const props = defineProps<{ visible: boolean; recipient: InvoiceRecipientDto | null }>();
const emit = defineEmits<{
  'update:visible': [value: boolean];
  saved: [recipient: InvoiceRecipientDto];
}>();

const { confirmAction } = useConfirmAction();

const form = ref<RecipientFormValue | null>(null);
const bank = ref<BankDetails | null>(null);
const initial = ref('');
const saving = ref(false);
const error = ref('');

const snapshot = () => JSON.stringify([form.value, bank.value]);
const dirty = computed(() => form.value !== null && snapshot() !== initial.value);

watch(
  () => [props.visible, props.recipient] as const,
  ([visible, recipient]) => {
    if (!visible || !recipient) return;
    form.value = fromRecipientDto(recipient);
    bank.value = bankDetailsOf(recipient);
    initial.value = snapshot();
    error.value = '';
  },
  { immediate: true },
);

async function requestClose() {
  if (saving.value) return;
  if (dirty.value) {
    const discard = await confirmAction({
      message: 'You have unsaved changes. Discard them?',
      header: 'Discard changes?',
      acceptLabel: 'Discard changes',
      rejectLabel: 'Keep editing',
      danger: true,
    });
    if (!discard) return;
  }
  emit('update:visible', false);
}

function onVisibleChange(value: boolean) {
  if (value) emit('update:visible', true);
  else void requestClose();
}

async function save() {
  if (!form.value || !bank.value || !props.recipient) return;
  saving.value = true;
  error.value = '';
  try {
    const res = await requestJson(`/api/invoice-recipient/${props.recipient.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...toRecipientData(form.value), bankDetails: bank.value }),
    });
    if (!res.ok) {
      error.value = errorMessage(res);
      return;
    }
    emit('saved', res.body as unknown as InvoiceRecipientDto);
    emit('update:visible', false);
  } catch {
    error.value = 'Network error while saving';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    header="Edit recipient"
    :style="{ width: '40rem', maxWidth: '95vw' }"
    :closable="!saving"
    data-testid="recipient-dialog"
    @update:visible="onVisibleChange"
  >
    <form v-if="form && bank" class="stack" @submit.prevent="save">
      <Message v-if="error" severity="error" data-testid="recipient-dialog-error">
        {{ error }}
      </Message>
      <h4 class="section-title">Address</h4>
      <div class="field">
        <label for="recipient-salutation">Salutation</label>
        <InputText id="recipient-salutation" v-model="form.salutation" fluid />
      </div>
      <div class="field">
        <label for="recipient-name">Name</label>
        <InputText id="recipient-name" v-model="form.name" fluid />
      </div>
      <div class="field">
        <label for="recipient-street">Street</label>
        <InputText id="recipient-street" v-model="form.street" fluid />
      </div>
      <div class="field">
        <label for="recipient-city">City</label>
        <InputText id="recipient-city" v-model="form.city" fluid />
      </div>
      <h4 class="section-title">Email</h4>
      <div class="field">
        <label for="recipient-email">Email</label>
        <InputText id="recipient-email" v-model="form.email" type="email" fluid />
      </div>
      <h4 class="section-title">Direct debit</h4>
      <BankDetailsFields v-model="bank" :fallback-holder="form.name" id-prefix="recipient-bank" />
      <div class="row row--between">
        <span />
        <div class="row gap-sm">
          <Button
            label="Cancel"
            severity="secondary"
            outlined
            :disabled="saving"
            data-testid="recipient-cancel"
            @click="requestClose"
          />
          <Button
            type="submit"
            label="Save"
            icon="pi pi-check"
            :loading="saving"
            data-testid="recipient-save"
          />
        </div>
      </div>
    </form>
  </Dialog>
</template>
