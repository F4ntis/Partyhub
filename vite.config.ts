import { defineConfig } from 'vite';

export default defineConfig({
  base: '/Partyhub/',
  build: {
    outDir: 'dist',
    target: 'es2020'
  }
});
