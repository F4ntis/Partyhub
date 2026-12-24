export interface Route {
  path: string;
  params: URLSearchParams;
}

export function parseRoute(hash: string = location.hash): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path, params: new URLSearchParams(query) };
}

/** Zmienia adres bez wywoływania `hashchange`. */
export function replaceRoute(hash: string): void {
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
}

export function onRouteChange(fn: () => void): void {
  window.addEventListener('hashchange', fn);
}
