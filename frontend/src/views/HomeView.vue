<script setup lang="ts">
import Card from 'primevue/card';
import Message from 'primevue/message';
import type { AreaKey } from 'shared';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import PageHeader from '../components/ui/PageHeader.vue';
import { useAuthStore } from '../stores/auth';

interface Tile {
  key: string;
  title: string;
  icon: string;
  description: string;
  links: { label: string; to: string; area?: AreaKey }[];
  /** Shown only to users with this area; the settings tile filters its links instead. */
  area?: AreaKey;
}

const tiles: Tile[] = [
  {
    key: 'invoice',
    area: 'invoice',
    title: 'Invoice',
    icon: 'pi pi-file',
    description: 'Create and manage invoices.',
    links: [{ label: 'Open Invoice', to: '/invoice' }],
  },
  {
    key: 'donation-receipt',
    area: 'donation-receipt',
    title: 'Donation Receipt',
    icon: 'pi pi-heart',
    description: 'Create and manage donation receipts.',
    links: [{ label: 'Open Donation Receipt', to: '/donation-receipt' }],
  },
  {
    key: 'instructor',
    area: 'instructor',
    title: 'Instructor Rent',
    icon: 'pi pi-users',
    description: 'Calculate room rent for instructors.',
    links: [{ label: 'Open Instructor Rent', to: '/instructor' }],
  },
  {
    key: 'settings',
    title: 'Settings',
    icon: 'pi pi-cog',
    description: 'Templates, email and association data.',
    links: [
      { label: 'Invoice settings', to: '/invoice/settings', area: 'invoice' },
      { label: 'Receipt settings', to: '/donation-receipt/settings', area: 'donation-receipt' },
    ],
  },
  {
    key: 'admin',
    area: 'admin',
    title: 'Administration',
    icon: 'pi pi-shield',
    description: 'Decide which groups may use which area.',
    links: [{ label: 'Open Administration', to: '/admin' }],
  },
];

const auth = useAuthStore();
const route = useRoute();

const visibleTiles = computed(() =>
  tiles
    .filter((tile) => !tile.area || auth.hasArea(tile.area))
    .map((tile) => ({
      ...tile,
      links: tile.links.filter((link) => !link.area || auth.hasArea(link.area)),
    }))
    .filter((tile) => tile.links.length > 0),
);
</script>

<template>
  <div class="page">
    <PageHeader title="Dashboard" />
    <Message v-if="route.query.denied" severity="warn" data-testid="denied">
      You don't have access to that page.
    </Message>
    <Message v-if="auth.user && auth.areas.length === 0" severity="info" data-testid="no-access">
      <p class="no-access__line">You don't have access to any area yet — ask an admin.</p>
      <p class="no-access__line">
        Signed in as {{ auth.user.name }} ({{ auth.user.username }}). Your groups:
        {{ auth.user.groups.length ? auth.user.groups.join(', ') : 'none' }}
      </p>
    </Message>
    <div class="tiles">
      <Card
        v-for="tile in visibleTiles"
        :key="tile.key"
        :data-testid="`tile-${tile.key}`"
        class="tile"
      >
        <template #title>
          <h3 class="tile__title">
            <span :class="tile.icon" aria-hidden="true" />
            {{ tile.title }}
          </h3>
        </template>
        <template #content>
          <p class="muted tile__description">{{ tile.description }}</p>
          <div class="row gap-sm">
            <RouterLink v-for="link in tile.links" :key="link.to" :to="link.to" class="tile__link">
              {{ link.label }} <span class="pi pi-arrow-right" aria-hidden="true" />
            </RouterLink>
          </div>
        </template>
      </Card>
    </div>
  </div>
</template>

<style scoped>
.no-access__line {
  margin: 0;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
  gap: 1.5rem;
}

.tile__title {
  margin: 0;
  font-size: inherit;
  font-weight: inherit;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.tile__description {
  margin: 0 0 1rem;
}

.tile__link {
  color: var(--p-primary-color);
  text-decoration: none;
  font-weight: 500;
}

.tile__link:hover {
  text-decoration: underline;
}
</style>
