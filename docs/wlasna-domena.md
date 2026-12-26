# Przejście na własną domenę (jeszcze niewdrożone)

Przykład: `pyknijmy.pl` (dostępności nie sprawdzałem).

1. Kup domenę. W DNS dodaj rekordy A na adresy GitHub Pages z dokumentacji GitHuba i CNAME `www` → `f4ntis.github.io`.
2. Repo → Settings → Pages → **Custom domain** → wpisz domenę, po chwili włącz **Enforce HTTPS**.
3. Dodaj plik `public/CNAME` z samą nazwą domeny.
4. Sprawdź `base` w `vite.config.ts` (musi działać z korzenia domeny).
5. Zamień `/Pyknijmy/` na `/` w: `index.html` (favicon, apple-touch-icon, manifest) i `public/manifest.webmanifest`.
6. Zamień adres w: canonical, `og:url`, `og:image`, JSON-LD, `public/sitemap.xml`, `public/robots.txt`.
7. W Search Console dodaj nową usługę i prześlij sitemapę.
