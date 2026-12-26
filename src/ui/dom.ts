import type { PlayerPublic } from '../core/contracts';
import { isMuted, toggleMuted } from '../core/sound';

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

/**
 * Pisanie bez celowania w pole: klawisze trafiają do `input`, a stuknięcie w dowolne
 * miejsce ekranu gry ustawia fokus (w obsłudze kliknięcia, inaczej iOS nie otworzy klawiatury).
 */
export function captureTyping(input: HTMLInputElement): () => void {
  const usable = () => input.isConnected && !input.hidden && !input.closest('[hidden]') && !input.disabled;
  const onKey = (e: KeyboardEvent) => {
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || !usable()) return;
    const active = document.activeElement;
    if (active === input || active?.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === ' ' && active?.closest('button, a, summary')) return;
    input.focus({ preventScroll: true });
  };
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element;
    if (!usable() || !target.closest('.play') || target.closest('button, a, input, textarea, select, summary, label, .scores')) return;
    input.focus({ preventScroll: true });
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('click', onClick);
  return () => {
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('click', onClick);
  };
}

/** Przycisk wyciszenia dźwięków (stan zapamiętany na urządzeniu). */
export function muteButton(): HTMLButtonElement {
  const label = () => (isMuted() ? '🔇 Dźwięk wyłączony' : '🔊 Dźwięk włączony');
  const b = h('button', { type: 'button', class: 'small mute' }, label());
  b.addEventListener('click', () => {
    toggleMuted();
    b.textContent = label();
  });
  return b;
}

/** Uruchamia animację CSS od nowa. */
export function flash(el: HTMLElement, name: string): void {
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
}
