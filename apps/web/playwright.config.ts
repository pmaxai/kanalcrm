import { defineConfig, devices } from '@playwright/test';

/**
 * Browser-Test gegen den laufenden Server-Stack, gestartet über infra/tests/browser-test.sh.
 * Läuft nicht in `pnpm test`, weil er echte Container braucht.
 */
export default defineConfig({
  testDir: './e2e',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  timeout: 60_000,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_BASE_URL,
    locale: 'de-AT',
    timezoneId: 'Europe/Vienna',
    // Wegwerf-Stack mit eigener Zertifizierungsstelle. Das Zertifikat prüft stack-test.sh
    // mit dem Stammzertifikat; hier geht es um den Ablauf im Browser.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
  },
});
