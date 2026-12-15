import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  timeout: 60000,
  workers: 1,
  use: {
    actionTimeout: 7000,
    // Chromium uses its UI language for the field order in native date controls.
    launchOptions: { args: ['--lang=zh-CN'] },
    screenshot: 'only-on-failure',
  },
})
