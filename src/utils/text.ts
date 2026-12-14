import * as cheerio from 'cheerio';

/** Minúsculas, sem acentos e com espaços colapsados — base para comparações. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Converte HTML em texto puro legível. */
export function htmlToText(html: string): string {
  if (!html) return '';
  const $ = cheerio.load(`<body>${html}</body>`);
  $('script, style').remove();
  $('br').replaceWith('\n');
  $('p, li, div, h1, h2, h3, h4, h5, h6').each((_, el) => {
    $(el).append('\n');
  });
  return $('body')
    .text()
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Chave usada para detectar a mesma vaga publicada em fontes diferentes. */
export function fingerprint(title: string, company: string): string {
  const clean = (s: string): string =>
    normalizeText(s)
      .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return `${clean(company)}|${clean(title)}`;
}

/** Faz o parse de uma data; retorna `null` para entradas inválidas. */
export function parseDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
