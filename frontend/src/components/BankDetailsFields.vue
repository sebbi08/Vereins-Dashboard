<script setup lang="ts">
import DatePicker from 'primevue/datepicker';
import InputText from 'primevue/inputtext';
import { type BankDetails, normalizeBankDetails, validateBankDetails } from 'shared';
import { computed, ref } from 'vue';
import { fromIsoDate, toIsoDate } from '../utils/format';

type Field = keyof BankDetails;

const props = withDefaults(defineProps<{ fallbackHolder?: string; idPrefix?: string }>(), {
  fallbackHolder: '',
  idPrefix: 'bank',
});
const model = defineModel<BankDetails>({ required: true });

/** Which field the shared validation message belongs to. */
const MESSAGE_FIELDS: [string, Field][] = [
  ['Account holder', 'accountHolder'],
  ['IBAN', 'iban'],
  ['BIC', 'bic'],
  ['Mandate reference', 'mandateReference'],
  ['Mandate signature date', 'mandateSignatureDate'],
];

const touched = ref<Set<Field>>(new Set());

const issue = computed(() => {
  const message = validateBankDetails(
    normalizeBankDetails(model.value),
    false,
    toIsoDate(new Date()),
  );
  if (!message) return null;
  const field = MESSAGE_FIELDS.find(([prefix]) => message.startsWith(prefix))?.[1];
  return field ? { field, message } : null;
});

function errorFor(field: Field): string | null {
  return issue.value?.field === field && touched.value.has(field) ? issue.value.message : null;
}

function touch(field: Field) {
  touched.value = new Set(touched.value).add(field);
}

function set(field: Field, value: string) {
  model.value = { ...model.value, [field]: value };
}

/** Starting to enter the account or mandate fills an empty holder from the name. */
function setStarting(field: 'iban' | 'mandateReference', value: string) {
  const holder = !model.value.accountHolder.trim() && value ? props.fallbackHolder : '';
  model.value = {
    ...model.value,
    [field]: value,
    ...(holder ? { accountHolder: holder } : {}),
  };
}

const dateValue = computed<Date | null>({
  get: () => fromIsoDate(model.value.mandateSignatureDate),
  set: (date) => {
    set('mandateSignatureDate', date ? toIsoDate(date) : '');
    touch('mandateSignatureDate');
  },
});
</script>

<template>
  <div class="stack" data-testid="bank-details">
    <div class="field">
      <label :for="`${idPrefix}-holder`">Account holder</label>
      <InputText
        :id="`${idPrefix}-holder`"
        :model-value="model.accountHolder"
        :invalid="!!errorFor('accountHolder')"
        data-testid="bank-holder"
        fluid
        @update:model-value="set('accountHolder', $event ?? '')"
        @blur="touch('accountHolder')"
      />
      <small v-if="errorFor('accountHolder')" class="field-error" data-testid="bank-holder-error">
        {{ errorFor('accountHolder') }}
      </small>
    </div>
    <div class="field">
      <label :for="`${idPrefix}-iban`">IBAN</label>
      <InputText
        :id="`${idPrefix}-iban`"
        :model-value="model.iban"
        :invalid="!!errorFor('iban')"
        autocomplete="off"
        data-testid="bank-iban"
        fluid
        @update:model-value="setStarting('iban', $event ?? '')"
        @blur="touch('iban')"
      />
      <small v-if="errorFor('iban')" class="field-error" data-testid="bank-iban-error">
        {{ errorFor('iban') }}
      </small>
    </div>
    <div class="field">
      <label :for="`${idPrefix}-bic`">BIC <span class="muted">(optional)</span></label>
      <InputText
        :id="`${idPrefix}-bic`"
        :model-value="model.bic"
        :invalid="!!errorFor('bic')"
        autocomplete="off"
        data-testid="bank-bic"
        fluid
        @update:model-value="set('bic', $event ?? '')"
        @blur="touch('bic')"
      />
      <small v-if="errorFor('bic')" class="field-error" data-testid="bank-bic-error">
        {{ errorFor('bic') }}
      </small>
    </div>
    <div class="field">
      <label :for="`${idPrefix}-mandate`">Mandate reference</label>
      <InputText
        :id="`${idPrefix}-mandate`"
        :model-value="model.mandateReference"
        :invalid="!!errorFor('mandateReference')"
        autocomplete="off"
        data-testid="bank-mandate"
        fluid
        @update:model-value="setStarting('mandateReference', $event ?? '')"
        @blur="touch('mandateReference')"
      />
      <small
        v-if="errorFor('mandateReference')"
        class="field-error"
        data-testid="bank-mandate-error"
      >
        {{ errorFor('mandateReference') }}
      </small>
    </div>
    <div class="field">
      <label :for="`${idPrefix}-signed`">Mandate signed on</label>
      <DatePicker
        v-model="dateValue"
        :input-id="`${idPrefix}-signed`"
        :invalid="!!errorFor('mandateSignatureDate')"
        date-format="dd.mm.yy"
        show-icon
        show-clear
        data-testid="bank-signed"
        fluid
      />
      <small
        v-if="errorFor('mandateSignatureDate')"
        class="field-error"
        data-testid="bank-signed-error"
      >
        {{ errorFor('mandateSignatureDate') }}
      </small>
    </div>
  </div>
</template>

<style scoped>
.field-error {
  color: var(--p-red-500);
}
</style>
