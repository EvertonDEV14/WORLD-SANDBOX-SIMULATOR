/** Minimal DOM helpers (no framework). */

type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, unknown> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'html') el.innerHTML = String(v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

export function num(n: number, digits = 0): string {
  return n.toLocaleString('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/** Compact population figure: 1.234, 12,3 mil, 4,56 mi. */
export function compact(n: number): string {
  if (n < 10000) return Math.round(n).toLocaleString('pt-BR');
  if (n < 1e6) return (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
  return (n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' mi';
}

export function pct(v: number): string {
  return Math.round(v * 100) + '%';
}

/** Inline SVG sparkline for a series. */
export function sparkline(values: number[], width = 260, height = 46): string {
  if (values.length < 2) return '';
  let max = 0;
  for (const v of values) if (v > max) max = v;
  max = Math.max(1, max);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 3 - (v / max) * (height - 8)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><polygon points="0,${height} ${pts} ${width},${height}" class="spark-fill"/><polyline points="${pts}" class="spark-line"/></svg>`;
}

/** Horizontal meter 0..1 with a semantic colour. */
export function meter(v: number, good = true): string {
  const c = Math.max(0, Math.min(1, v));
  const cls = good ? (c >= 0.8 ? 'ok' : c >= 0.55 ? 'warn' : 'bad') : c <= 0.2 ? 'ok' : c <= 0.5 ? 'warn' : 'bad';
  return `<span class="meter"><span class="meter-bar ${cls}" style="width:${(c * 100).toFixed(0)}%"></span></span>`;
}

/**
 * Two-step confirmation without a browser dialog (dialogs are suppressed in sandboxed hosts):
 * the first click arms the button, a second click within a few seconds runs the action.
 */
export function confirmClick(button: HTMLElement, armedLabel: string, action: () => void): void {
  const original = button.textContent ?? '';
  let timer = 0;
  button.addEventListener('click', () => {
    if (button.dataset.armed === '1') {
      window.clearTimeout(timer);
      button.dataset.armed = '';
      button.textContent = original;
      action();
      return;
    }
    button.dataset.armed = '1';
    button.textContent = armedLabel;
    timer = window.setTimeout(() => {
      button.dataset.armed = '';
      button.textContent = original;
    }, 3500);
  });
}

/** True when the page runs inside a sandbox that blocks file downloads. */
export function isSandboxed(): boolean {
  return (window as unknown as { __WS_SANDBOX?: boolean }).__WS_SANDBOX === true;
}
