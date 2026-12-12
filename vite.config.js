import { defineConfig } from 'vite';

// Amplify inyecta estas variables durante el build. Las pasamos al bundle
// porque el SDK y Web Push las necesitan en el navegador (todas son publicas:
// la URL del backend, la clave publicable y la clave publica VAPID).
export default defineConfig({
  define: {
    'process.env.AMPLIFY_BACKEND_URL': JSON.stringify(process.env.AMPLIFY_BACKEND_URL || ''),
    'process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(
      process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY || ''
    ),
    'process.env.VITE_VAPID_PUBLIC_KEY': JSON.stringify(process.env.VITE_VAPID_PUBLIC_KEY || ''),
    'process.env.VITE_PUSH_API_URL': JSON.stringify(process.env.VITE_PUSH_API_URL || ''),
  },
});
