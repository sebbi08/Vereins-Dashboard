import { createPinia } from 'pinia';
import 'primeicons/primeicons.css';
import PrimeVue from 'primevue/config';
import ConfirmationService from 'primevue/confirmationservice';
import ToastService from 'primevue/toastservice';
import { createApp } from 'vue';
import App from './App.vue';
import './assets/layout.css';
import { applyStoredTheme } from './composables/useThemeMode';
import { primeVueOptions } from './primevue';
import router from './router';
import { loginUrl, useAuthStore } from './stores/auth';
import { installSessionExpiryHandler } from './utils/sessionExpiry';

applyStoredTheme();
installSessionExpiryHandler();

const app = createApp(App);
app.use(createPinia());

async function boot() {
  const { pathname, search } = window.location;
  // The signed-out page is the one place that needs no session
  if (pathname !== '/signed-out') {
    const state = await useAuthStore().load();
    if (state === 'signed-out') {
      window.location.assign(loginUrl(pathname + search));
      return;
    }
  }
  app.use(router);
  app.use(PrimeVue, primeVueOptions(import.meta.env.VITE_PRIMEUI_LICENSE));
  app.use(ToastService);
  app.use(ConfirmationService);
  app.mount('#app');
}

boot().catch((err: unknown) => {
  console.error('The app could not be loaded:', err);
  document.getElementById('app')!.textContent =
    'The app could not be loaded. Please reload the page.';
});
