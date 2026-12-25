import { defineConfig, type Plugin } from 'vite';

// Adres strony wynika z nazwy repo (GitHub Actions podaje GITHUB_REPOSITORY), więc zmiana nazwy nic nie psuje.
const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? 'F4ntis/pyknijmy').split('/');
const SITE_URL = `https://${owner.toLowerCase()}.github.io/${repo}/`;

function seo(): Plugin {
  return {
    name: 'pyknijmy-seo',
    transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', SITE_URL),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}sitemap.xml\n` });
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${SITE_URL}</loc></url>\n</urlset>\n`
      });
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [seo()],
  build: {
    outDir: 'dist',
    target: 'es2020'
  }
});
