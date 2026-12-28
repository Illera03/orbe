import { defineConfig, devices } from '@playwright/test'

// PW_PORT evita reutilizar el servidor de otro worktree con reuseExistingServer.
const PORT = Number(process.env.PW_PORT ?? 4173)

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  // Con más workers las páginas WebGL compiten por la GPU y sus fotogramas no llegan a tiempo (como en CI).
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  // Con la máquina cargada (o sin GPU, en el runner) el hilo principal tarda: con 30 s por prueba y 5 s por espera
  // fallaban a ratos la cámara, la leyenda y el buscador de la ficha (#167). Solo alarga lo que iba a fallar.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}/orbe/`, locale: 'es-ES' },
  projects: [
    { name: 'chromium', testMatch: '*.e2e.ts', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', testMatch: '*.e2e.ts', use: { ...devices['Desktop Safari'] } },
    // Solo los recorridos esenciales (`tag: '@esencial'`).
    { name: 'firefox', testMatch: '*.e2e.ts', grep: /@esencial/, use: { ...devices['Desktop Firefox'] } },
    { name: 'capturas', testMatch: 'capturas.ts', use: { ...devices['Desktop Chrome'] } },
    { name: 'miniaturas', testMatch: 'miniaturas.ts', use: { ...devices['Desktop Chrome'] } },
  ],
  // Sirve el build de producción (base /orbe/), igual que GitHub Pages. En CI el paso anterior ya ha compilado.
  webServer: {
    command: `${process.env.CI ? '' : 'npm run build && '}npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/orbe/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
