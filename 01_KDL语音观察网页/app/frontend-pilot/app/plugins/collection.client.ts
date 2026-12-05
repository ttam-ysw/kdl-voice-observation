import { defineNuxtPlugin } from '#app';
import { createPinia } from 'pinia';
import { createRuntime, runtimeKey } from '../../src/runtime.ts';
import { ensureCurrentBrowserParticipant } from '../../../data/browser-participant-roster.mjs';
import { browserMaintenanceKey, browserMaintenanceBootKey, createBrowserMaintenanceControl } from '../../src/services/browser-maintenance-control.ts';

export default defineNuxtPlugin({
  name: 'collection-runtime',
  async setup(nuxtApp) {
    const maintenance = createBrowserMaintenanceControl();
    nuxtApp.vueApp.provide(browserMaintenanceKey, maintenance);
    // A reloaded maintenance page must remain operable without constructing the
    // business runtime or opening any business repository.
    const blocked = (await maintenance.status()).blocked;
    nuxtApp.vueApp.provide(browserMaintenanceBootKey, blocked);
    if (blocked) return;
    // Registration precedes every online or local surface. Unmount does not
    // retire a profile or turn a disconnected device into a stopped device.
    try { await ensureCurrentBrowserParticipant('nuxt-managed'); }
    catch (error) { if ((await maintenance.status()).blocked) { nuxtApp.vueApp.provide(browserMaintenanceBootKey, true); return; } throw error; }
    // The app owns one client service. Route pages never serialize or dispose it.
    nuxtApp.vueApp.use(createPinia());
    const runtime = nuxtApp.vueApp.runWithContext(() => createRuntime());
    nuxtApp.vueApp.provide(runtimeKey, runtime);
    nuxtApp.vueApp.onUnmount(() => runtime.destroy());
  },
});
