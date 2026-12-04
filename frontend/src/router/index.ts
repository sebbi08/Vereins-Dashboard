import HomeView from '@/views/HomeView.vue';
import { loginUrl, useAuthStore } from '@/stores/auth';
import type { AreaKey } from 'shared';
import { createRouter, createWebHistory } from 'vue-router';

declare module 'vue-router' {
  interface RouteMeta {
    area?: AreaKey;
    public?: boolean;
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    {
      path: '/donation-receipt',
      name: 'donation-receipt',
      meta: { area: 'donation-receipt' },
      component: () => import('@/views/DonationReceiptView.vue'),
    },
    {
      path: '/donation-receipt/new',
      name: 'donation-receipt-new',
      meta: { area: 'donation-receipt' },
      component: () => import('@/views/DonationReceiptFormView.vue'),
    },
    {
      path: '/donation-receipt/:id',
      name: 'donation-receipt-detail',
      meta: { area: 'donation-receipt' },
      component: () => import('@/views/DonationReceiptDetailView.vue'),
    },
    {
      path: '/donation-receipt/:id/revision',
      name: 'donation-receipt-revision',
      meta: { area: 'donation-receipt' },
      component: () => import('@/views/DonationReceiptFormView.vue'),
    },
    {
      path: '/invoice',
      name: 'invoice',
      component: () => import('@/views/InvoiceView.vue'),
      meta: { area: 'invoice' },
    },
    {
      path: '/invoice/new',
      name: 'invoice-new',
      meta: { area: 'invoice' },
      component: () => import('@/views/InvoiceFormView.vue'),
    },
    {
      path: '/invoice/payment-import',
      name: 'invoice-payment-import',
      meta: { area: 'invoice' },
      component: () => import('@/views/InvoicePaymentImportView.vue'),
    },
    {
      path: '/invoice/direct-debit',
      name: 'invoice-direct-debit',
      meta: { area: 'invoice' },
      component: () => import('@/views/DirectDebitView.vue'),
    },
    {
      path: '/invoice/draft/:draftId',
      name: 'invoice-draft',
      meta: { area: 'invoice' },
      component: () => import('@/views/InvoiceFormView.vue'),
    },
    {
      path: '/invoice/:id',
      name: 'invoice-detail',
      meta: { area: 'invoice' },
      component: () => import('@/views/InvoiceDetailView.vue'),
    },
    {
      path: '/invoice/:id/revision',
      name: 'invoice-revision',
      meta: { area: 'invoice' },
      component: () => import('@/views/InvoiceFormView.vue'),
    },
    {
      path: '/invoice/settings',
      name: 'invoice-settings',
      meta: { area: 'invoice' },
      component: () => import('@/views/InvoiceSettingsView.vue'),
    },
    {
      path: '/donation-receipt/settings',
      name: 'donation-receipt-settings',
      meta: { area: 'donation-receipt' },
      component: () => import('@/views/SettingsView.vue'),
    },
    {
      path: '/instructor',
      name: 'instructor',
      meta: { area: 'instructor' },
      component: () => import('@/views/InstructorView.vue'),
    },
    {
      path: '/instructor/new',
      name: 'instructor-new',
      meta: { area: 'instructor' },
      component: () => import('@/views/InstructorFormView.vue'),
    },
    {
      path: '/instructor/:id',
      name: 'instructor-detail',
      meta: { area: 'instructor' },
      component: () => import('@/views/InstructorFormView.vue'),
    },
    {
      path: '/admin',
      name: 'admin',
      meta: { area: 'admin' },
      component: () => import('@/views/AdminView.vue'),
    },
    {
      path: '/signed-out',
      name: 'signed-out',
      component: () => import('@/views/SignedOutView.vue'),
      meta: { public: true },
    },
    {
      path: '/settings',
      redirect: '/donation-receipt/settings',
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
    },
  ],
});

router.beforeEach((to) => {
  const auth = useAuthStore();
  // Only /signed-out boots without a session; any other page needs the login first.
  if (!auth.user && !to.meta.public) {
    window.location.assign(loginUrl(to.fullPath));
    return false;
  }
  const area = to.meta.area;
  if (area && !auth.hasArea(area)) return { name: 'home', query: { denied: '1' } };
  return true;
});

export default router;
