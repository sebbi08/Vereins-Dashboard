<script setup lang="ts">
import Button from 'primevue/button';
import Card from 'primevue/card';
import Checkbox from 'primevue/checkbox';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import DatePicker from 'primevue/datepicker';
import Message from 'primevue/message';
import {
  defaultCollectionDate,
  validateCreditor,
  type DirectDebitCreditor,
  type DirectDebitExportDto,
  type DirectDebitOpenItem,
  type InvoiceRecipientDto,
} from 'shared';
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import DirectDebitExports from '../components/DirectDebitExports.vue';
import RecipientEditDialog from '../components/RecipientEditDialog.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import { useConfirmAction } from '../composables/useConfirmAction';
import { useNotify } from '../composables/useNotify';
import { fileNameFrom, saveBlob } from '../utils/download';
import { formatCents, fromIsoDate, toIsoDate } from '../utils/format';
import { errorMessage, requestJson, type JsonResponse } from '../utils/requestJson';

const router = useRouter();
const notify = useNotify();
const { confirmAction } = useConfirmAction();

const open = ref<DirectDebitOpenItem[]>([]);
const exports = ref<DirectDebitExportDto[]>([]);
const creditor = ref<DirectDebitCreditor | null>(null);
const loading = ref(true);
const selectedIds = ref<Set<number>>(new Set());
const downloading = ref(false);
const undoingId = ref<number | null>(null);
const editingRecipient = ref<InvoiceRecipientDto | null>(null);
const dialogVisible = ref(false);

const today = () => fromIsoDate(toIsoDate(new Date())) as Date;
const collectionDate = ref<Date | null>(fromIsoDate(defaultCollectionDate(toIsoDate(new Date()))));
const minDate = computed(() => {
  const date = today();
  date.setDate(date.getDate() + 1);
  return date;
});

const creditorComplete = computed(
  () => creditor.value !== null && !validateCreditor(creditor.value),
);
const selectedItems = computed(() => open.value.filter((i) => selectedIds.value.has(i.invoiceId)));
const totalCents = computed(() => selectedItems.value.reduce((sum, i) => sum + i.amountCents, 0));
const canDownload = computed(
  () => creditorComplete.value && selectedItems.value.length > 0 && collectionDate.value !== null,
);

function invoicesText(count: number): string {
  return `${count} ${count === 1 ? 'invoice' : 'invoices'}`;
}

/** Complete rows are selected, except those the user had deselected before the reload. */
function setOpen(items: DirectDebitOpenItem[]) {
  const deselected = new Set(
    open.value
      .filter((i) => i.bankDetailsComplete && !selectedIds.value.has(i.invoiceId))
      .map((i) => i.invoiceId),
  );
  open.value = items;
  selectedIds.value = new Set(
    items
      .filter((i) => i.bankDetailsComplete && !deselected.has(i.invoiceId))
      .map((i) => i.invoiceId),
  );
}

async function loadList<T>(url: string, what: string, apply: (value: T) => void) {
  try {
    const res = await requestJson(url);
    if (!res.ok) throw new Error('load failed');
    apply(res.body as unknown as T);
  } catch {
    notify.error(`${what} could not be loaded`);
  }
}

// requestJson types the body as an object; the lists are arrays
const loadOpen = () =>
  loadList<DirectDebitOpenItem[]>('/api/direct-debit/open', 'Open invoices', setOpen);
const loadExports = () =>
  loadList<DirectDebitExportDto[]>('/api/direct-debit/exports', 'SEPA files', (v) => {
    exports.value = v;
  });
const loadCreditor = () =>
  loadList<DirectDebitCreditor>('/api/settings/direct-debit', 'Club details', (v) => {
    creditor.value = v;
  });

onMounted(async () => {
  await Promise.all([loadOpen(), loadExports(), loadCreditor()]);
  loading.value = false;
});

function toggle(item: DirectDebitOpenItem, selected: boolean) {
  const next = new Set(selectedIds.value);
  if (selected) next.add(item.invoiceId);
  else next.delete(item.invoiceId);
  selectedIds.value = next;
}

function editRecipient(item: DirectDebitOpenItem) {
  editingRecipient.value = item.recipient;
  dialogVisible.value = true;
}

async function onRecipientSaved() {
  await loadOpen();
}

async function download() {
  if (!canDownload.value || !collectionDate.value) return;
  const count = selectedItems.value.length;
  downloading.value = true;
  try {
    const res = await fetch('/api/direct-debit/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceIds: selectedItems.value.map((i) => i.invoiceId),
        collectionDate: toIsoDate(collectionDate.value),
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      notify.error(body.error || `Server error (${res.status})`);
      if (res.status === 409) await Promise.all([loadOpen(), loadExports()]);
      return;
    }
    saveBlob(
      await res.blob(),
      fileNameFrom(res.headers.get('Content-Disposition'), 'sepa-lastschrift.xml'),
    );
    notify.success(`SEPA file with ${invoicesText(count)} created`);
    await Promise.all([loadOpen(), loadExports()]);
  } catch {
    notify.error('Network error');
    // the export may have been committed before the connection broke
    await Promise.all([loadOpen(), loadExports()]);
  } finally {
    downloading.value = false;
  }
}

async function undo(entry: DirectDebitExportDto) {
  const confirmed = await confirmAction({
    message:
      'Only undo this file if it was not uploaded or the bank rejected it. Otherwise its invoices will be collected again with the next file.',
    header: 'Undo SEPA file',
    acceptLabel: 'Undo',
    danger: true,
  });
  if (!confirmed) return;
  undoingId.value = entry.id;
  try {
    const res: JsonResponse = await requestJson(`/api/direct-debit/exports/${entry.id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      notify.error(errorMessage(res));
      return;
    }
    notify.success('SEPA file undone');
  } catch {
    notify.error('Network error');
    return;
  } finally {
    undoingId.value = null;
  }
  await Promise.all([loadOpen(), loadExports()]);
}
</script>

<template>
  <div class="page">
    <PageHeader title="Direct debits">
      <template #actions>
        <Button
          label="Back"
          icon="pi pi-arrow-left"
          text
          severity="secondary"
          @click="router.push('/invoice')"
        />
      </template>
    </PageHeader>

    <p v-if="loading" class="muted">Loading…</p>
    <div v-else class="stack gap-lg">
      <Message v-if="!creditorComplete" severity="warn" data-testid="creditor-missing">
        Set up the club's direct debit details first.
        <router-link to="/invoice/settings?tab=direct-debit">Open settings</router-link>
      </Message>

      <section class="stack gap-sm">
        <div class="row row--between">
          <h3 class="section-title">Open</h3>
          <div class="row gap-sm">
            <label for="collection-date">Collection date</label>
            <DatePicker
              v-model="collectionDate"
              input-id="collection-date"
              data-testid="collection-date"
              date-format="dd.mm.yy"
              :min-date="minDate"
              show-icon
            />
          </div>
        </div>

        <DataTable :value="open" data-key="invoiceId" size="small" data-testid="open-table">
          <template #empty>No invoices are open for direct debit.</template>
          <Column header-style="width: 3rem">
            <template #body="{ data }">
              <span :data-testid="`select-${data.invoiceId}`">
                <Checkbox
                  :model-value="selectedIds.has(data.invoiceId)"
                  binary
                  :disabled="!data.bankDetailsComplete || downloading"
                  :aria-label="`Select invoice ${data.invoiceNumber}`"
                  @update:model-value="(value: boolean) => toggle(data, value)"
                />
              </span>
            </template>
          </Column>
          <Column field="invoiceNumber" header="Number" />
          <Column header="Recipient">
            <template #body="{ data }">{{ data.recipient.name }}</template>
          </Column>
          <Column field="title" header="Title" />
          <Column header="Amount" class="col-amount">
            <template #body="{ data }">{{ formatCents(data.amountCents) }}</template>
          </Column>
          <Column header-style="width: 12rem">
            <template #body="{ data }">
              <Button
                v-if="!data.bankDetailsComplete"
                label="Bank details missing"
                icon="pi pi-exclamation-triangle"
                severity="warn"
                text
                size="small"
                :data-testid="`bank-missing-${data.invoiceId}`"
                @click="editRecipient(data)"
              />
            </template>
          </Column>
        </DataTable>

        <div class="row row--between">
          <span data-testid="selection-summary">
            {{ selectedItems.length }} selected · {{ formatCents(totalCents) }}
          </span>
          <Button
            label="Download SEPA file"
            icon="pi pi-download"
            :disabled="!canDownload"
            :loading="downloading"
            data-testid="download-sepa"
            @click="download"
          />
        </div>
      </section>

      <section class="stack gap-sm">
        <h3 class="section-title">Exported</h3>
        <Card>
          <template #content>
            <DirectDebitExports :exports="exports" :busy-id="undoingId" @undo="undo" />
          </template>
        </Card>
      </section>
    </div>

    <RecipientEditDialog
      v-model:visible="dialogVisible"
      :recipient="editingRecipient"
      @saved="onRecipientSaved"
    />
  </div>
</template>

<style scoped>
:deep(.col-amount) {
  text-align: right;
  white-space: nowrap;
}
</style>
