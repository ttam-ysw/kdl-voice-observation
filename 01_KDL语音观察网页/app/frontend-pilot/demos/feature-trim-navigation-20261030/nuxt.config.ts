import { defineNuxtConfig } from 'nuxt/config';
export default defineNuxtConfig({
  compatibilityDate: '2026-10-15', ssr: false, devtools: { enabled: false }, buildDir: '.demo-build',
  app: { baseURL: '/design/feature-trim-navigation-20261030-e7b3/', head: {
    title: 'KDL · 课堂与TGMD完整演示', htmlAttrs: { lang: 'zh-CN' },
    viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
    link: [{rel:'icon',type:'image/png',href:'/design/feature-trim-navigation-20261030-e7b3/kdl-logo.png'}],
    meta: [{name:'robots',content:'noindex,nofollow'},{name:'referrer',content:'no-referrer'}],
  } },
  experimental: { appManifest: false },
  typescript: { strict: true, tsConfig: { compilerOptions: { allowImportingTsExtensions: true } } },
  sourcemap: { server: false, client: false },
});
