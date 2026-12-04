<script setup lang="ts">
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import { AREAS, type AdminAccessDto, type AreaKey } from 'shared';
import { computed, ref, watch } from 'vue';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';

interface Row {
  name: string;
  areas: AreaKey[];
}

const props = defineProps<{ access: AdminAccessDto }>();
const emit = defineEmits<{ save: [groups: Row[]] }>();

function editableRows(access: AdminAccessDto): Row[] {
  return access.groups
    .filter((group) => group.name !== access.adminGroup)
    .map((group) => ({ name: group.name, areas: [...group.areas] }));
}

const rows = ref<Row[]>(editableRows(props.access));
const saved = ref(JSON.stringify(rows.value));
watch(
  () => props.access,
  (access) => {
    rows.value = editableRows(access);
    saved.value = JSON.stringify(rows.value);
  },
);

const dirty = computed(() => JSON.stringify(rows.value) !== saved.value);
useUnsavedChangesGuard(() => dirty.value);

const allAreas = AREAS.map((area) => area.key);
// Admin group first with every area, then the editable rows
const tableRows = computed(() => [
  { name: props.access.adminGroup, areas: [...allAreas], locked: true },
  ...rows.value.map((row) => ({ ...row, locked: false })),
]);

function toggle(name: string, area: AreaKey, checked: boolean) {
  const row = rows.value.find((entry) => entry.name === name);
  if (!row) return;
  // Keep the area order of AREAS so unchanged tables compare equal
  row.areas = allAreas.filter((key) => (key === area ? checked : row.areas.includes(key)));
}

const newName = ref('');
const nameError = ref('');

function addGroup() {
  const name = newName.value.trim();
  if (!name) {
    nameError.value = 'Enter a group name.';
    return;
  }
  if (name === props.access.adminGroup || rows.value.some((row) => row.name === name)) {
    nameError.value = 'This group is already in the table.';
    return;
  }
  rows.value.push({ name, areas: [] });
  newName.value = '';
  nameError.value = '';
}

function removeGroup(name: string) {
  rows.value = rows.value.filter((row) => row.name !== name);
}

function save() {
  emit(
    'save',
    rows.value.map((row) => ({ name: row.name, areas: [...row.areas] })),
  );
}
</script>

<template>
  <div class="stack">
    <DataTable :value="tableRows" data-key="name" size="small" data-testid="access-table">
      <Column header="Nextcloud group">
        <template #body="{ data }">
          {{ data.name }}
          <span v-if="data.locked" class="muted">(always all areas)</span>
        </template>
      </Column>
      <Column v-for="area in AREAS" :key="area.key" :header="area.label">
        <template #body="{ data }">
          <Checkbox
            binary
            :model-value="data.areas.includes(area.key)"
            :disabled="data.locked"
            :aria-label="`${data.name}: ${area.label}`"
            :data-testid="`grant-${data.name}-${area.key}`"
            @update:model-value="toggle(data.name, area.key, Boolean($event))"
          />
        </template>
      </Column>
      <Column header-style="width: 4rem" body-style="text-align: right">
        <template #body="{ data }">
          <Button
            v-if="!data.locked"
            icon="pi pi-trash"
            text
            rounded
            severity="danger"
            :aria-label="`Remove ${data.name}`"
            :data-testid="`remove-${data.name}`"
            @click="removeGroup(data.name)"
          />
        </template>
      </Column>
    </DataTable>

    <div class="row row--between">
      <div class="field">
        <div class="row gap-sm">
          <InputText
            v-model="newName"
            placeholder="Nextcloud group name"
            aria-label="New group name"
            :invalid="!!nameError"
            data-testid="new-group-name"
            @keydown.enter.prevent="addGroup"
          />
          <Button
            label="Add group"
            icon="pi pi-plus"
            severity="secondary"
            outlined
            data-testid="add-group"
            @click="addGroup"
          />
        </div>
        <Message
          v-if="nameError"
          severity="error"
          size="small"
          variant="simple"
          data-testid="add-group-error"
        >
          {{ nameError }}
        </Message>
      </div>
      <Button
        label="Save"
        icon="pi pi-check"
        :disabled="!dirty"
        data-testid="save-access"
        @click="save"
      />
    </div>
  </div>
</template>
