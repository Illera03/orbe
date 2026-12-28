/* global process, module */
// Lighthouse CI sobre el build servido con `vite preview` en /orbe/, como GitHub Pages.
// Uso: LH_FORM=desktop|mobile npx lhci autorun --config=lighthouserc.cjs (antes, npm run build).
const PORT = 4174
const desktop = process.env.LH_FORM === 'desktop'

// SPEC fija LCP y CLS solo en escritorio.
const CARGA = desktop
  ? {
      'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
      'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
    }
  : {}

module.exports = {
  ci: {
    collect: {
      startServerCommand: `npm run preview -- --port ${PORT} --strictPort`,
      startServerReadyPattern: 'Local',
      url: [`http://localhost:${PORT}/orbe/`, `http://localhost:${PORT}/orbe/es/acerca/`],
      numberOfRuns: 3,
      settings: {
        ...(desktop ? { preset: 'desktop' } : {}),
        // Chrome sin sandbox en el runner de Linux y con WebGL por software: ya no lo activa solo cuando falta la GPU, y
        // sin él se mediría el aviso de «sin WebGL2» en vez del mapa (lo comprueba tests/lighthouse-resumen.mjs).
        // Con movimiento reducido el globo se pinta pero no gira: girando, la página nunca queda en reposo y cada pasada
        // agota los 45 s de espera.
        chromeFlags: '--no-sandbox --enable-unsafe-swiftshader --force-prefers-reduced-motion',
      },
    },
    assert: {
      // lhci juzga la mejor de las 3 ejecuciones (agregación optimista por defecto).
      assertMatrix: [
        {
          // Umbrales de D39, con el globo y WebGL por software: bloquean regresiones; los de SPEC se miden a mano.
          matchingUrlPattern: '/orbe/(\\?.*)?$',
          assertions: {
            'categories:performance': ['error', { minScore: desktop ? 0.56 : 0.57 }],
            'categories:accessibility': ['error', { minScore: 0.95 }],
            'categories:seo': ['error', { minScore: 0.9 }],
            ...CARGA,
          },
        },
        {
          // Estática y sin JavaScript.
          matchingUrlPattern: '/acerca/$',
          assertions: {
            'categories:performance': ['error', { minScore: 0.95 }],
            'categories:accessibility': ['error', { minScore: 0.95 }],
            'categories:seo': ['error', { minScore: 0.9 }],
            ...CARGA,
          },
        },
      ],
    },
    upload: {
      target: 'filesystem',
      outputDir: `lighthouse/${desktop ? 'escritorio' : 'movil'}`,
    },
  },
}
