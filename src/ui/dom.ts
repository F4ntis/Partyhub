import type { PlayerPublic } from '../core/contracts';

type Child = Node | string | number | null | undefined | false;

export interface Attrs {
  class?: string;
  onClick?: (e: MouseEvent) => void;
  [key: string]: unknown;
}

/** Jedyny sposób tworzenia elementów. Teksty zawsze jako węzły tekstowe (nigdy HTML). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === 'value') (el as unknown as HTMLInputElement).value = String(value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Przebudowuje zawartość tylko przy zmianie klucza — nie gubi fokusu ani kliknięć. */
export function keyed(host: HTMLElement, key: unknown, build: () => (Child | Child[])[]): void {
  const k = JSON.stringify(key);
  if (host.dataset.key === k) return;
  host.dataset.key = k;
  host.replaceChildren(
    ...build()
      .flat()
      .filter((c): c is Node | string | number => c !== null && c !== undefined && c !== false)
      .map((c) => (c instanceof Node ? c : document.createTextNode(String(c))))
  );
}

export function textInput(attrs: Attrs = {}): HTMLInputElement {
  return h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'send', ...attrs });
}

export function dot(p: PlayerPublic): HTMLElement {
  return h('span', { class: `dot c${p.colorIndex}`, 'aria-hidden': 'true' }, p.slot);
}

export function chip(p: PlayerPublic | undefined, extra?: Child): HTMLElement {
  if (!p) return h('span', { class: 'chip' }, '—');
  return h('span', { class: `chip soft${p.colorIndex}${p.connected ? '' : ' off'}` }, dot(p), h('span', { class: 'nick' }, p.nick), extra);
}
