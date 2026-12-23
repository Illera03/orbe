import { defineConfig, devices } from '@playwright/test'

// PW_PORT evita reutilizar el servidor de otro worktree con reuseExistingServer.
const PORT = Number(process.env.PW_PORT ?? 4173)

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  // Con más workers las páginas WebGL compiten por la GPU y el rAF de la PoC de deck.gl no llega (como en CI).
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  // Sin GPU, cargar el globo y arrastrarlo pasa a veces de los 30 s por defecto en el runner.
  timeout: process.env.CI ? 60_000 : 30_000,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}/orbe/`, locale: 'es-ES' },
  projects: [
    { name: 'chromium', testMatch: '*.e2e.ts', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', testMatch: '*.e2e.ts', use: { ...devices['Desktop Safari'] } },
    { name: 'capturas', testMatch: 'capturas.ts', use: { ...devices['Desktop Chrome'] } },
  ],
  // Sirve el build de producción (base /orbe/), igual que GitHub Pages. En CI el paso anterior ya ha compilado.
  webServer: {
    command: `${process.env.CI ? '' : 'npm run build && '}npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/orbe/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
