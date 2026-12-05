import { defineNuxtConfig } from 'nuxt/config';
export default defineNuxtConfig({
  compatibilityDate: '2026-10-15', ssr: false, devtools: { enabled: false }, buildDir: '.demo-build',
  app: { baseURL: '/design/feature-trim-demo-20261029-a7f2c9/', head: {
    title: 'KDL · 功能精简演示', htmlAttrs: { lang: 'zh-CN' },
    viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
    meta: [{name:'robots',content:'noindex,nofollow'},{name:'referrer',content:'no-referrer'}],
  } },
  experimental: { appManifest: false },
  typescript: { strict: true, tsConfig: { compilerOptions: { allowImportingTsExtensions: true } } },
  sourcemap: { server: false, client: false },
});
