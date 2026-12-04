<script setup lang="ts">
import Button from 'primevue/button';
import Menu from 'primevue/menu';
import SelectButton from 'primevue/selectbutton';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useConfirmAction } from '../composables/useConfirmAction';
import { type ThemeMode, useThemeMode } from '../composables/useThemeMode';
import { discardUnsavedChanges, hasUnsavedChanges } from '../composables/useUnsavedChangesGuard';
import { useAuthStore } from '../stores/auth';
import { activeNavKey, visibleNavItems } from './navItems';

withDefaults(defineProps<{ showBrand?: boolean }>(), { showBrand: true });

const route = useRoute();
const auth = useAuthStore();
const navItems = computed(() => visibleNavItems(auth.areas));
const activeKey = computed(() => activeNavKey(route.path, navItems.value));

const { confirmAction } = useConfirmAction();

async function signOut() {
  if (hasUnsavedChanges()) {
    const discard = await confirmAction({
      message: 'You have unsaved changes. Sign out and discard them?',
      header: 'Unsaved changes',
      acceptLabel: 'Discard and sign out',
      rejectLabel: 'Keep editing',
      danger: true,
    });
    if (!discard) return;
    // Else the browser would ask again when the page goes to the provider's logout
    discardUnsavedChanges();
  }
  await auth.logout();
}

const { mode, setMode } = useThemeMode();
const themeOptions: { label: string; value: ThemeMode; icon: string }[] = [
  { label: 'System', value: 'system', icon: 'pi pi-desktop' },
  { label: 'Light', value: 'light', icon: 'pi pi-sun' },
  { label: 'Dark', value: 'dark', icon: 'pi pi-moon' },
];

const appVersion = import.meta.env.VITE_APP_VERSION;
</script>

<template>
  <div class="app-nav">
    <h1 v-if="showBrand" class="app-nav__brand">MV Dashboard</h1>

    <nav v-if="auth.user" aria-label="Main navigation">
      <Menu :model="navItems" class="app-nav__menu" aria-label="Main navigation menu">
        <template #item="{ item, props }">
          <RouterLink v-slot="{ href, navigate }" :to="item.route" custom>
            <a
              :href="href"
              v-bind="props.action"
              :data-testid="`nav-${item.key}`"
              :aria-current="item.key === activeKey ? 'page' : undefined"
              class="app-nav__link"
              :class="{
                'app-nav__link--active': item.key === activeKey,
                'app-nav__link--sub': item.sub,
              }"
              @click="navigate"
            >
              <span :class="item.icon" aria-hidden="true" />
              <span>{{ item.label }}</span>
            </a>
          </RouterLink>
        </template>
      </Menu>
    </nav>

    <div class="app-nav__footer">
      <div v-if="auth.user" class="app-nav__user">
        <span class="app-nav__user-name" data-testid="user-name">{{ auth.user.name }}</span>
        <Button
          label="Sign out"
          icon="pi pi-sign-out"
          severity="secondary"
          size="small"
          text
          data-testid="sign-out"
          @click="signOut"
        />
      </div>
      <SelectButton
        :model-value="mode"
        :options="themeOptions"
        option-label="label"
        option-value="value"
        :allow-empty="false"
        data-testid="theme-toggle"
        aria-label="Color mode"
        size="small"
        @update:model-value="setMode"
      >
        <template #option="{ option }">
          <span :class="option.icon" aria-hidden="true" />
          <span>{{ option.label }}</span>
        </template>
      </SelectButton>
      <p class="app-nav__version">Version {{ appVersion }}</p>
    </div>
  </div>
</template>

<style scoped>
.app-nav {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 1rem;
}

.app-nav__brand {
  margin: 0;
  padding: 0.5rem 0.75rem;
  font-size: 1.25rem;
  font-weight: 700;
}

.app-nav__menu {
  width: 100%;
  border: none;
  background: transparent;
}

.app-nav__link {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  text-decoration: none;
}

.app-nav__link--sub {
  padding-left: 2.25rem;
  font-size: 0.875rem;
}

.app-nav__link--active {
  color: var(--p-primary-color);
  font-weight: 600;
}

.app-nav__footer {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 0 0.75rem;
}

.app-nav__user {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.app-nav__user-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-nav__version {
  margin: 0;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
}
</style>
