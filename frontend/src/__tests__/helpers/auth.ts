import { createPinia, setActivePinia, type Pinia } from 'pinia';
import type { AreaKey } from 'shared';
import { useAuthStore } from '../../stores/auth';

export const ALL_AREAS: AreaKey[] = ['invoice', 'donation-receipt', 'instructor', 'admin'];

/** A Pinia whose auth store is already signed in with the given areas. */
export function authPinia(
  areas: AreaKey[],
  user = { username: 'anna', name: 'Anna Beispiel', groups: ['vorstand'] },
): Pinia {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  auth.user = user;
  auth.areas = areas;
  return pinia;
}
