<script setup lang="ts">
import Button from 'primevue/button';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../components/ui/PageHeader.vue';
import { loginUrl } from '../stores/auth';

const route = useRoute();
// Set by the backend when discovery or the login callback failed for good
const loginFailed = computed(() => route.query.error === 'login-failed');

function signIn() {
  window.location.assign(loginUrl('/'));
}
</script>

<template>
  <div class="page">
    <PageHeader title="Signed out" />
    <div class="stack">
      <p v-if="loginFailed" class="muted" data-testid="login-failed">
        Sign-in failed. Try again later or tell an admin.
      </p>
      <p v-else class="muted">You are signed out.</p>
      <div class="row">
        <Button
          label="Sign in again"
          icon="pi pi-sign-in"
          data-testid="sign-in-again"
          @click="signIn"
        />
      </div>
    </div>
  </div>
</template>
