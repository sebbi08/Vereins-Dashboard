<script setup lang="ts">
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import ToggleSwitch from 'primevue/toggleswitch';
import type { SmtpSettings } from 'shared';
import { computed, onMounted, ref } from 'vue';
import { useNotify } from '../../composables/useNotify';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import { errorMessage, requestJson } from '../../utils/requestJson';

const notify = useNotify();

const settings = ref<SmtpSettings>({
  smtpHost: '',
  smtpPort: '587',
  smtpUser: '',
  smtpPassword: '',
  smtpSecure: 'false',
});
const loaded = ref(false);
const loadFailed = ref(false);
const saving = ref(false);
const saved = ref('');
const dirty = computed(() => loaded.value && JSON.stringify(settings.value) !== saved.value);
useUnsavedChangesGuard(() => dirty.value);

async function load() {
  try {
    const res = await requestJson('/api/admin/smtp');
    if (!res.ok) throw new Error('load failed');
    Object.assign(settings.value, res.body);
    saved.value = JSON.stringify(settings.value);
    loaded.value = true;
  } catch {
    loadFailed.value = true;
    notify.error('Error loading SMTP settings');
  }
}

async function save() {
  if (!loaded.value) return;
  saving.value = true;
  try {
    const res = await requestJson('/api/admin/smtp', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings.value),
    });
    if (!res.ok) {
      notify.error(errorMessage(res));
      return;
    }
    saved.value = JSON.stringify(settings.value);
    notify.success('SMTP settings saved');
  } catch {
    notify.error('Network error');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="stack">
    <Message v-if="loadFailed" severity="error" data-testid="smtp-load-error">
      SMTP settings could not be loaded. Reload the page to try again.
    </Message>
    <div class="grid-2">
      <div class="field">
        <label for="smtp-host">SMTP Host</label>
        <InputText
          id="smtp-host"
          v-model="settings.smtpHost"
          placeholder="smtp.example.com"
          fluid
        />
      </div>
      <div class="field">
        <label for="smtp-port">SMTP Port</label>
        <InputText id="smtp-port" v-model="settings.smtpPort" placeholder="587" fluid />
      </div>
      <div class="field">
        <label for="smtp-user">SMTP User</label>
        <InputText
          id="smtp-user"
          v-model="settings.smtpUser"
          placeholder="user@example.com"
          fluid
        />
      </div>
      <div class="field">
        <label for="smtp-password">SMTP Password</label>
        <InputText
          id="smtp-password"
          v-model="settings.smtpPassword"
          type="password"
          autocomplete="new-password"
          fluid
        />
      </div>
    </div>
    <div class="row gap-sm">
      <ToggleSwitch
        v-model="settings.smtpSecure"
        input-id="smtp-secure"
        true-value="true"
        false-value="false"
      />
      <label for="smtp-secure">Use TLS (Secure)</label>
    </div>
    <div class="row gap-sm">
      <Button
        label="Save SMTP Settings"
        icon="pi pi-check"
        :loading="saving"
        :disabled="!loaded || !dirty"
        data-testid="save-smtp"
        @click="save"
      />
    </div>
  </div>
</template>
