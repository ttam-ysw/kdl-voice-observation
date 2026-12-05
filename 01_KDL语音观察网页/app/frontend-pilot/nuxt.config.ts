import { defineNuxtConfig } from 'nuxt/config';

export default defineNuxtConfig({
  compatibilityDate: '2026-10-15',
  ssr: false,
  devtools: { enabled: false },
  app: {
    baseURL: '/app/',
    head: {
      title: 'KDL · 课堂工作台',
      htmlAttrs: { lang: 'zh-CN' },
      bodyAttrs: { class: 'fusion-demo-body fusion-card-body' },
      viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
      meta: [
        { name: 'referrer', content: 'no-referrer' },
        { name: 'color-scheme', content: 'light' },
      ],
    },
  },
  css: ['~/assets/pilot-entry.css'],
  experimental: { appManifest: false },
  typescript: {
    strict: true,
    tsConfig: {
      compilerOptions: {
        allowJs: false,
        noUnusedLocals: true,
        noUnusedParameters: true,
        allowImportingTsExtensions: true,
      },
    },
    // Paths are relative to the generated .nuxt TypeScript projects. Include the
    // existing typed adapters and ambient declarations during this first batch.
    appTsConfig: { include: ['../src/**/*.ts', '../src/**/*.vue'] },
  },
});
