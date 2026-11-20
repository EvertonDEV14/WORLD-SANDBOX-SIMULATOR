import type { Bloc } from './country';

/**
 * Portuguese articles for organisation names ("a União…", "o Mercado…"): the gender comes from
 * the first word of the name.
 */

const FEMININE = new Set(['união', 'comunidade', 'zona', 'associação', 'aliança', 'liga', 'organização', 'federação', 'cooperação', 'parceria', 'conferência']);

export function orgFeminine(name: string): boolean {
  const first = name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return FEMININE.has(first);
}

/** "a União Econômica do Norte" / "o Mercado Comum de Kasora". */
export function orgO(b: Pick<Bloc, 'name'>): string {
  return `${orgFeminine(b.name) ? 'a' : 'o'} ${b.name}`;
}

/** "da União…" / "do Mercado…". */
export function orgDo(b: Pick<Bloc, 'name'>): string {
  return `${orgFeminine(b.name) ? 'da' : 'do'} ${b.name}`;
}

export const orgDe = orgDo;

/** "na União…" / "no Mercado…". */
export function orgNo(b: Pick<Bloc, 'name'>): string {
  return `${orgFeminine(b.name) ? 'na' : 'no'} ${b.name}`;
}

/** "à União…" / "ao Mercado…". */
export function orgAo(b: Pick<Bloc, 'name'>): string {
  return `${orgFeminine(b.name) ? 'à' : 'ao'} ${b.name}`;
}

/** "Nasce a" / "Nasce o" with the capital letter. */
export function orgO1(b: Pick<Bloc, 'name'>): string {
  const t = orgO(b);
  return t.charAt(0).toUpperCase() + t.slice(1);
}
