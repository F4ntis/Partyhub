import { defineConfig } from 'vite';

// Adresy SEO (canonical, OG, robots.txt, sitemap.xml) są wpisane w index.html i public/.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2020'
  }
});
