import { describe, expect, it } from 'vitest';
import { fingerprint, htmlToText, normalizeText, parseDate, truncate } from '../src/utils/text.js';

describe('utils/text', () => {
  it('normalizeText remove acentos, caixa e espaços extras', () => {
    expect(normalizeText('  Estágio   em\nENGENHARIA  ')).toBe('estagio em engenharia');
  });

  it('htmlToText converte HTML em texto e descarta scripts', () => {
    const html = '<p>Olá <b>mundo</b></p><script>alert(1)</script><ul><li>A</li><li>B</li></ul>';
    expect(htmlToText(html)).toBe('Olá mundo\nA\nB');
    expect(htmlToText('')).toBe('');
  });

  it('truncate adiciona reticências apenas quando necessário', () => {
    expect(truncate('abc', 5)).toBe('abc');
    expect(truncate('abcdefgh', 5)).toBe('abcd…');
  });

  it('fingerprint ignora acentos, pontuação e marcadores entre colchetes', () => {
    expect(fingerprint('[Remoto] Estágio Dev (Júnior)', 'ACME S.A.')).toBe(
      fingerprint('Estagio   Dev', 'acme s a'),
    );
  });

  it('parseDate lida com strings, números e valores inválidos', () => {
    expect(parseDate('2026-12-14T10:00:00Z')?.toISOString()).toBe('2026-12-14T10:00:00.000Z');
    expect(parseDate(0)?.toISOString()).toBe('1970-01-01T00:00:00.000Z');
    expect(parseDate('não é data')).toBeNull();
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate('')).toBeNull();
  });
});
