<script setup lang="ts">
import Button from 'primevue/button';
import PageHeader from '../components/ui/PageHeader.vue';
import { loginUrl } from '../stores/auth';

function signIn() {
  window.location.assign(loginUrl('/'));
}
</script>

<template>
  <div class="page">
    <PageHeader title="Signed out" />
    <div class="stack">
      <p class="muted">You are signed out.</p>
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
