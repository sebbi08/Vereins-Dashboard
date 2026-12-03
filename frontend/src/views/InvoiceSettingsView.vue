<script setup lang="ts">
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import Tag from 'primevue/tag';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import {
  bankDetailsComplete,
  type DirectDebitCreditor,
  type EmailSettings,
  type InvoiceRecipientDto,
  type TemplateDto,
} from 'shared';
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import RecipientEditDialog from '../components/RecipientEditDialog.vue';
import TemplateCard from '../components/TemplateCard.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import { useConfirmAction } from '../composables/useConfirmAction';
import { useNotify } from '../composables/useNotify';
import { errorMessage, requestJson } from '../utils/requestJson';
import { useAppStore } from '../stores/app';
import { isControlClick } from '../utils/tableRowClick';

const router = useRouter();
const route = useRoute();
const TAB_VALUES = ['template', 'email', 'recipients', 'direct-debit'];
const queryTab = Array.isArray(route.query.tab) ? route.query.tab[0] : route.query.tab;
const initialTab = queryTab && TAB_VALUES.includes(queryTab) ? queryTab : 'template';
const store = useAppStore();
const notify = useNotify();
const { confirmAction } = useConfirmAction();

// ── Template ─────────────────────────────
const template = ref<TemplateDto | null>(null);

async function loadTemplate() {
  try {
    const res = await fetch('/api/templates');
    if (!res.ok) throw new Error('load failed');
    const all = (await res.json()) as TemplateDto[];
    template.value = all.find((t) => t.type === 'RECHNUNG') ?? null;
  } catch {
    notify.error('Error loading template');
  }
}

async function onTemplateUploaded() {
  try {
    await loadTemplate();
  } finally {
    await store.checkTemplates();
  }
}

// ── Email ─────────────────────────────
const emailSettings = ref<EmailSettings>({
  smtpHost: '',
  smtpPort: '587',
  smtpUser: '',
  smtpPassword: '',
  smtpSecure: 'false',
  emailSubject: '',
  emailBody: '',
  emailTestAddress: '',
});
const envMode = ref('');
const emailLoaded = ref(false);
/** The test email uses the saved settings, so edits must be saved before testing them. */
const savedEmailSettings = ref('');
const emailSettingsEdited = computed(
  () => emailLoaded.value && JSON.stringify(emailSettings.value) !== savedEmailSettings.value,
);
const emailLoadFailed = ref(false);
const emailSaving = ref(false);
const emailTesting = ref(false);

async function loadEmailSettings() {
  try {
    const res = await fetch('/api/email-settings');
    if (!res.ok) throw new Error('load failed');
    Object.assign(emailSettings.value, await res.json());
    savedEmailSettings.value = JSON.stringify(emailSettings.value);
    emailLoaded.value = true;
  } catch {
    emailLoadFailed.value = true;
    notify.error('Error loading email settings');
  }
}

async function loadEnvMode() {
  try {
    const res = await fetch('/api/email-settings/mode');
    if (res.ok) envMode.value = ((await res.json()) as { mode: string }).mode;
  } catch {
    // unknown mode: no tag
  }
}

async function saveEmailSettings() {
  if (!emailLoaded.value) return;
  emailSaving.value = true;
  try {
    const res = await fetch('/api/email-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(emailSettings.value),
    });
    if (!res.ok) throw new Error('save failed');
    savedEmailSettings.value = JSON.stringify(emailSettings.value);
    notify.success('Email settings saved');
  } catch {
    notify.error('Error saving email settings');
  } finally {
    emailSaving.value = false;
  }
}

async function sendTestEmail() {
  emailTesting.value = true;
  try {
    const res = await fetch('/api/email-settings/test', { method: 'POST' });
    const data = (await res.json()) as { message?: string; error?: string };
    if (res.ok) notify.success(data.message || 'Test email sent');
    else notify.error(data.error || 'Failed to send test email');
  } catch {
    notify.error('Network error');
  } finally {
    emailTesting.value = false;
  }
}

// ── Recipients ─────────────────────────────
const recipients = ref<InvoiceRecipientDto[]>([]);
const recLoading = ref(false);
const recSearch = ref('');
const editingRecipient = ref<InvoiceRecipientDto | null>(null);
const editDialogVisible = ref(false);

const filteredRecipients = computed(() => {
  const q = recSearch.value.trim().toLowerCase();
  if (!q) return recipients.value;
  return recipients.value.filter(
    (r) =>
      r.name.toLowerCase().includes(q) ||
      r.street.toLowerCase().includes(q) ||
      r.city.toLowerCase().includes(q) ||
      (r.email ?? '').toLowerCase().includes(q),
  );
});

const recipientCountText = computed(() =>
  recSearch.value.trim()
    ? `${filteredRecipients.value.length} of ${recipients.value.length} recipients`
    : `${recipients.value.length} ${recipients.value.length === 1 ? 'recipient' : 'recipients'}`,
);

async function loadRecipients() {
  recLoading.value = true;
  try {
    const res = await fetch('/api/invoice-recipient?all=true');
    if (!res.ok) throw new Error('load failed');
    recipients.value = await res.json();
  } catch {
    notify.error('Error loading recipients');
  } finally {
    recLoading.value = false;
  }
}

/** Only recipients without documents can be deleted; the server explains when one is in use. */
async function deleteRecipient(item: { id: number; name: string }) {
  const confirmed = await confirmAction({
    message: `Delete recipient ${item.name}? This cannot be undone.`,
    header: 'Delete recipient',
    acceptLabel: 'Delete',
    danger: true,
  });
  if (!confirmed) return;
  try {
    const res = await requestJson(`/api/invoice-recipient/${item.id}`, { method: 'DELETE' });
    if (!res.ok) {
      notify.error(errorMessage(res));
      return;
    }
    recipients.value = recipients.value.filter((entry) => entry.id !== item.id);
    notify.success('Recipient deleted');
  } catch {
    notify.error('Network error while deleting');
  }
}

function openRecipient(item: InvoiceRecipientDto) {
  editingRecipient.value = item;
  editDialogVisible.value = true;
}

function onRecipientRowClick(event: DataTableRowClickEvent<InvoiceRecipientDto>) {
  if (isControlClick(event.originalEvent)) return;
  openRecipient(event.data);
}

function onRecipientSaved(updated: InvoiceRecipientDto) {
  recipients.value = recipients.value.map((r) => (r.id === updated.id ? updated : r));
  notify.success('Recipient saved');
}

// ── Direct debit ─────────────────────────────
const creditor = ref<DirectDebitCreditor>({ name: '', iban: '', bic: '', creditorId: '' });
const creditorLoaded = ref(false);
const creditorSaving = ref(false);

async function loadCreditor() {
  try {
    const res = await requestJson('/api/settings/direct-debit');
    if (!res.ok) throw new Error('load failed');
    creditor.value = structuredClone(res.body) as unknown as DirectDebitCreditor;
    creditorLoaded.value = true;
  } catch {
    notify.error('Error loading direct debit settings');
  }
}

async function saveCreditor() {
  if (!creditorLoaded.value) return;
  creditorSaving.value = true;
  try {
    const res = await requestJson('/api/settings/direct-debit', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creditor.value),
    });
    if (!res.ok) {
      notify.error(errorMessage(res));
      return;
    }
    notify.success('Direct debit settings saved');
  } catch {
    notify.error('Network error');
  } finally {
    creditorSaving.value = false;
  }
}

onMounted(() => {
  void loadCreditor();
  void loadTemplate();
  void loadEmailSettings();
  void loadEnvMode();
  void loadRecipients();
});
</script>

<template>
  <div class="page">
    <PageHeader title="Invoice Settings">
      <template #actions>
        <Button
          label="Back"
          icon="pi pi-arrow-left"
          text
          severity="secondary"
          @click="router.back()"
        />
      </template>
    </PageHeader>

    <Tabs :value="initialTab">
      <TabList>
        <Tab value="template">Template &amp; preview</Tab>
        <Tab value="email">Email</Tab>
        <Tab value="recipients">Recipients</Tab>
        <Tab value="direct-debit">Direct debit</Tab>
      </TabList>
      <TabPanels>
        <TabPanel value="template">
          <TemplateCard
            type="RECHNUNG"
            label="Invoice (.docx)"
            accept=".docx"
            preview-title="Invoice Preview"
            :template="template"
            @uploaded="onTemplateUploaded"
          />
        </TabPanel>

        <TabPanel value="email">
          <div class="stack">
            <div class="row gap-sm">
              <h3 class="section-title">Email Settings</h3>
              <Tag
                v-if="envMode"
                :value="envMode === 'production' ? 'PROD' : 'DEV'"
                :severity="envMode === 'production' ? 'success' : 'warn'"
                data-testid="env-mode"
              />
            </div>
            <Message v-if="emailLoadFailed" severity="error" data-testid="email-load-error">
              Email settings could not be loaded. Reload the page to try again.
            </Message>
            <div class="grid-2">
              <div class="field">
                <label for="smtp-host">SMTP Host</label>
                <InputText
                  id="smtp-host"
                  v-model="emailSettings.smtpHost"
                  placeholder="smtp.example.com"
                  fluid
                />
              </div>
              <div class="field">
                <label for="smtp-port">SMTP Port</label>
                <InputText
                  id="smtp-port"
                  v-model="emailSettings.smtpPort"
                  placeholder="587"
                  fluid
                />
              </div>
              <div class="field">
                <label for="smtp-user">SMTP User</label>
                <InputText
                  id="smtp-user"
                  v-model="emailSettings.smtpUser"
                  placeholder="user@example.com"
                  fluid
                />
              </div>
              <div class="field">
                <label for="smtp-password">SMTP Password</label>
                <InputText
                  id="smtp-password"
                  v-model="emailSettings.smtpPassword"
                  type="password"
                  autocomplete="new-password"
                  fluid
                />
              </div>
            </div>
            <div class="row gap-sm">
              <ToggleSwitch
                v-model="emailSettings.smtpSecure"
                input-id="smtp-secure"
                true-value="true"
                false-value="false"
              />
              <label for="smtp-secure">Use TLS (Secure)</label>
            </div>
            <div class="field">
              <label for="email-subject">
                Email Subject
                <span class="muted">({number}, {salutation}, {name}, {title}, {email})</span>
              </label>
              <InputText
                id="email-subject"
                v-model="emailSettings.emailSubject"
                placeholder="Ihre Rechnung {number}"
                fluid
              />
            </div>
            <div class="field">
              <label for="email-body">
                Email Body
                <span class="muted">({salutation}, {name}, {number}, {title}, {email})</span>
              </label>
              <Textarea
                id="email-body"
                v-model="emailSettings.emailBody"
                rows="5"
                auto-resize
                fluid
              />
              <small class="muted" data-testid="email-template-hint">
                Changes apply to new drafts and invoices. Existing ones keep their text until it is
                reset from the template.
              </small>
            </div>
            <div class="field">
              <label for="email-test-address">
                Test Email Address
                <span class="muted">(dev: all invoices redirected here)</span>
              </label>
              <InputText
                id="email-test-address"
                v-model="emailSettings.emailTestAddress"
                type="email"
                placeholder="test@example.com"
                fluid
              />
            </div>
            <div class="row gap-sm">
              <Button
                label="Save Email Settings"
                icon="pi pi-check"
                :loading="emailSaving"
                :disabled="!emailLoaded"
                data-testid="save-email"
                @click="saveEmailSettings"
              />
              <Button
                label="Send Test Email"
                icon="pi pi-send"
                severity="secondary"
                outlined
                :loading="emailTesting"
                :disabled="emailSettingsEdited"
                data-testid="test-email"
                @click="sendTestEmail"
              />
            </div>
            <small v-if="emailSettingsEdited" class="muted" data-testid="test-email-hint">
              Save the settings to test them.
            </small>
          </div>
        </TabPanel>

        <TabPanel value="recipients">
          <DataTable
            :value="filteredRecipients"
            data-key="id"
            size="small"
            :loading="recLoading"
            :row-class="() => 'recipient-row'"
            data-testid="recipients-table"
            @row-click="onRecipientRowClick"
          >
            <template #header>
              <div class="row row--between">
                <IconField>
                  <InputIcon class="pi pi-search" />
                  <InputText
                    v-model="recSearch"
                    placeholder="Search recipients…"
                    aria-label="Search recipients"
                    data-testid="recipient-search"
                  />
                </IconField>
                <span class="muted" data-testid="recipient-count">{{ recipientCountText }}</span>
              </div>
            </template>
            <template #empty>No recipients found.</template>
            <Column field="name" header="Name" sortable />
            <Column field="city" header="City" sortable />
            <Column field="email" header="Email">
              <template #body="{ data }">{{ data.email ?? '–' }}</template>
            </Column>
            <Column header="Direct debit" header-style="width: 8rem">
              <template #body="{ data }">
                <i
                  v-if="bankDetailsComplete(data)"
                  class="pi pi-check"
                  aria-label="Bank details complete"
                  :data-testid="`direct-debit-ok-${data.id}`"
                />
                <span v-else class="muted">–</span>
              </template>
            </Column>
            <Column header-style="width: 7rem" body-style="text-align: right">
              <template #body="{ data }">
                <Button
                  icon="pi pi-pencil"
                  text
                  rounded
                  severity="secondary"
                  :aria-label="`Edit ${data.name}`"
                  :data-testid="`edit-recipient-${data.id}`"
                  @click="openRecipient(data)"
                />
                <Button
                  icon="pi pi-trash"
                  text
                  rounded
                  severity="danger"
                  :aria-label="`Delete ${data.name}`"
                  :data-testid="`delete-recipient-${data.id}`"
                  @click="deleteRecipient(data)"
                />
              </template>
            </Column>
          </DataTable>
        </TabPanel>

        <TabPanel value="direct-debit">
          <div class="stack">
            <h3 class="section-title">Direct debit</h3>
            <small class="muted">
              The club's account and creditor ID are written to every SEPA direct debit file.
            </small>
            <div class="grid-2">
              <div class="field">
                <label for="dd-name">Club name (account holder)</label>
                <InputText id="dd-name" v-model="creditor.name" fluid />
              </div>
              <div class="field">
                <label for="dd-iban">Club IBAN</label>
                <InputText id="dd-iban" v-model="creditor.iban" fluid />
              </div>
              <div class="field">
                <label for="dd-bic">BIC <span class="muted">(optional)</span></label>
                <InputText id="dd-bic" v-model="creditor.bic" fluid />
              </div>
              <div class="field">
                <label for="dd-creditor-id">Creditor ID (Gläubiger-ID)</label>
                <InputText id="dd-creditor-id" v-model="creditor.creditorId" fluid />
              </div>
            </div>
            <div class="row gap-sm">
              <Button
                label="Save Direct Debit Settings"
                icon="pi pi-check"
                :loading="creditorSaving"
                :disabled="!creditorLoaded"
                data-testid="save-direct-debit"
                @click="saveCreditor"
              />
            </div>
          </div>
        </TabPanel>
      </TabPanels>
    </Tabs>
    <RecipientEditDialog
      v-model:visible="editDialogVisible"
      :recipient="editingRecipient"
      @saved="onRecipientSaved"
    />
  </div>
</template>

<style scoped>
:deep(.recipient-row) {
  cursor: pointer;
}
</style>
