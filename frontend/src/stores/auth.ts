import { defineStore } from 'pinia';
import type { AreaKey, AuthMeDto } from 'shared';
import { ref } from 'vue';

/** Address that starts the login and brings the user back to `returnTo` afterwards. */
export function loginUrl(returnTo: string): string {
  return `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthMeDto['user'] | null>(null);
  const areas = ref<AreaKey[]>([]);

  async function load(): Promise<'ok' | 'signed-out'> {
    const res = await fetch('/api/auth/me');
    if (res.status === 401) return 'signed-out';
    if (!res.ok) throw new Error(`Could not load the session (${res.status})`);
    const me: AuthMeDto = await res.json();
    user.value = me.user;
    areas.value = me.areas;
    return 'ok';
  }

  function hasArea(key: AreaKey): boolean {
    return areas.value.includes(key);
  }

  async function logout(): Promise<void> {
    const res = await fetch('/api/auth/logout', { method: 'POST' });
    if (!res.ok) throw new Error(`Could not sign out (${res.status})`);
    const { redirectTo }: { redirectTo: string } = await res.json();
    window.location.assign(redirectTo);
  }

  return { user, areas, load, hasArea, logout };
});
