import base from './vite.config.js';
export default {
  ...base,
  base: './',
  build: {
    outDir: '/tmp/single',
    emptyOutDir: true,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
};
