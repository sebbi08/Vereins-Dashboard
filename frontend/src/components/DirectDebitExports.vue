<script setup lang="ts">
import Button from 'primevue/button';
import type { DirectDebitExportDto } from 'shared';
import { formatCents, formatDate, formatTimestampDate } from '../utils/format';

defineProps<{ exports: DirectDebitExportDto[]; busyId: number | null }>();
const emit = defineEmits<{ undo: [entry: DirectDebitExportDto] }>();

function hasPaid(entry: DirectDebitExportDto): boolean {
  return entry.invoices.some((invoice) => invoice.paid);
}

function invoicesText(count: number): string {
  return `${count} ${count === 1 ? 'invoice' : 'invoices'}`;
}
</script>

<template>
  <div class="stack gap-sm">
    <p v-if="exports.length === 0" class="muted">No SEPA files yet.</p>
    <div
      v-for="entry in exports"
      :key="entry.id"
      class="export"
      :data-testid="`export-${entry.id}`"
    >
      <div class="row row--between">
        <details class="export-details">
          <summary>
            {{ formatTimestampDate(entry.createdAt) }} · collection
            {{ formatDate(entry.collectionDate) }} · {{ invoicesText(entry.invoices.length) }} ·
            {{ formatCents(entry.totalCents) }}
          </summary>
          <ul class="export-invoices">
            <li v-for="invoice in entry.invoices" :key="invoice.invoiceId">
              <a :href="`/invoice/${invoice.invoiceId}`" target="_blank" rel="noopener">{{
                invoice.invoiceNumber
              }}</a>
              {{ invoice.recipientName }} · {{ formatCents(invoice.amountCents) }}
              <span v-if="invoice.paid" class="muted">(paid)</span>
            </li>
          </ul>
        </details>
        <span
          :title="hasPaid(entry) ? 'Contains paid invoices' : undefined"
          :data-testid="`undo-${entry.id}-wrap`"
        >
          <Button
            label="Undo"
            icon="pi pi-undo"
            severity="secondary"
            outlined
            size="small"
            :disabled="hasPaid(entry)"
            :loading="busyId === entry.id"
            :data-testid="`undo-${entry.id}`"
            @click="emit('undo', entry)"
          />
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.export {
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--p-content-border-color);
}

.export-details summary {
  cursor: pointer;
}

.export-invoices {
  margin: 0.5rem 0 0;
  padding-left: 1.25rem;
}
</style>
