import { defineConfig } from 'vite';

// Amplify inyecta estas dos variables durante el build. Las pasamos al bundle
// porque el SDK las necesita en el navegador (ambas son publicas).
export default defineConfig({
  define: {
    'process.env.AMPLIFY_BACKEND_URL': JSON.stringify(process.env.AMPLIFY_BACKEND_URL || ''),
    'process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY || ''
    ),
  },
});
