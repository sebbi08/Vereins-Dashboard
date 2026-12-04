<script setup lang="ts">
import Message from 'primevue/message';
import type { AdminAccessDto, AreaKey } from 'shared';
import { onMounted, ref } from 'vue';
import AccessTable from '../components/admin/AccessTable.vue';
import SmtpSettingsForm from '../components/admin/SmtpSettingsForm.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import { useNotify } from '../composables/useNotify';
import { errorMessage, requestJson } from '../utils/requestJson';

const notify = useNotify();
const access = ref<AdminAccessDto | null>(null);
const loadFailed = ref(false);

async function loadAccess() {
  try {
    const res = await requestJson('/api/admin/access');
    if (!res.ok) throw new Error('load failed');
    access.value = res.body as unknown as AdminAccessDto;
  } catch {
    loadFailed.value = true;
    notify.error('Error loading group access');
  }
}

async function saveAccess(groups: { name: string; areas: AreaKey[] }[]) {
  try {
    const res = await requestJson('/api/admin/access', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groups }),
    });
    if (!res.ok) {
      notify.error(errorMessage(res));
      return;
    }
    access.value = res.body as unknown as AdminAccessDto;
    notify.success('Access saved');
  } catch {
    notify.error('Network error');
  }
}

onMounted(loadAccess);
</script>

<template>
  <div class="page">
    <PageHeader title="Administration" />

    <section class="stack">
      <h3 class="section-title">Group access</h3>
      <small class="muted">
        Members of a Nextcloud group get the ticked areas. Groups that are not listed have no
        access.
      </small>
      <Message v-if="loadFailed" severity="error" data-testid="access-load-error">
        Group access could not be loaded. Reload the page to try again.
      </Message>
      <AccessTable v-if="access" :access="access" @save="saveAccess" />
    </section>

    <section class="stack admin-section">
      <h3 class="section-title">Email server (SMTP)</h3>
      <SmtpSettingsForm />
    </section>
  </div>
</template>

<style scoped>
.admin-section {
  margin-top: 2rem;
}
</style>
