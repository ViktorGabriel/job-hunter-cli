import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { escapeCsvField, escapeMarkdownCell, renderCsv, renderMarkdown, writeReports } from '../src/reports/index.js';
import { fileTimestamp, formatDateTime, type ReportMeta } from '../src/reports/format.js';
import { NOW, hoursAgo, makeJob } from './helpers/factories.js';

const meta: ReportMeta = {
  generatedAt: NOW,
  hours: 48,
  location: 'both',
  sources: [
    { id: 'remotive', name: 'Remotive', fetched: 10 },
    { id: 'github', name: 'GitHub (vagas BR)', fetched: 0, error: 'HTTP 403 | rate limit' },
  ],
};

const jobs = [
  makeJob({ source: 'remotive', title: 'Data Intern', company: 'Globex', location: 'Worldwide', postedAt: hoursAgo(10) }),
  makeJob({
    source: 'github',
    title: '[BH] Estágio | Backend',
    company: 'Acme',
    location: 'BH',
    remote: false,
    postedAt: hoursAgo(1),
    tags: ['Estágio', 'Node'],
  }),
];

describe('formatação de datas', () => {
  it('usa o fuso de São Paulo por padrão', () => {
    expect(formatDateTime(NOW)).toBe('14/12/2026 09:00');
    expect(fileTimestamp(NOW)).toBe('2026-12-14_090000');
    expect(fileTimestamp(NOW, 'UTC')).toBe('2026-12-14_120000');
  });
});

describe('renderMarkdown', () => {
  it('gera cabeçalho, resumo por fonte e tabela ordenada por data', () => {
    const md = renderMarkdown(jobs, meta);

    expect(md).toContain('# Vagas de estágio');
    expect(md).toContain('Janela: **últimas 48h** · Local: **Remoto ou Belo Horizonte/MG**');
    expect(md).toContain('| Remotive | 10 | 1 | ✅ OK |');
    expect(md).toContain('| GitHub (vagas BR) | 0 | 1 | ⚠️ HTTP 403 \\| rate limit |');
    expect(md).toContain('**Total: 2 vagas novas.**');

    const rows = md.split('\n').filter((line) => /^\| \d+ \|/.test(line));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('[\\[BH\\] Estágio \\| Backend](https://example.com/jobs/github/');
    expect(rows[0]).toContain('📍 BH/MG');
    expect(rows[1]).toContain('Worldwide · 🌎 Remoto');
  });

  it('marca datas estimadas', () => {
    const md = renderMarkdown([makeJob({ dateEstimated: true })], meta);
    expect(md).toMatch(/\| ~\d{2}\/\d{2}\/\d{4}/);
    expect(md).toContain('Data estimada');
  });

  it('mostra mensagem amigável quando não há vagas', () => {
    const md = renderMarkdown([], meta);
    expect(md).toContain('**Total: 0 vagas novas.**');
    expect(md).toContain('Nenhuma vaga nova encontrada');
  });

  it('escapeMarkdownCell escapa pipes, barras e quebras de linha', () => {
    expect(escapeMarkdownCell('a|b\\c\nd')).toBe('a\\|b\\\\c d');
  });
});

describe('renderCsv', () => {
  it('gera cabeçalho, BOM e linhas ordenadas com CRLF', () => {
    const csv = renderCsv(jobs);
    expect(csv.startsWith('﻿')).toBe(true);

    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe('publicada_em,data_estimada,titulo,empresa,local,remoto,fonte,url,tags');
    expect(lines[1]).toBe(
      `${hoursAgo(1).toISOString()},nao,[BH] Estágio | Backend,Acme,BH,nao,GitHub,${jobs[1]?.url},Estágio; Node`,
    );
    expect(lines[2]).toContain(',sim,Remotive,');
  });

  it('aceita outro delimitador e pode omitir o BOM', () => {
    const csv = renderCsv([makeJob({ company: 'A; B' })], { delimiter: ';', bom: false });
    expect(csv.startsWith('publicada_em;')).toBe(true);
    expect(csv).toContain(';"A; B";');
  });

  it('escapeCsvField segue a RFC 4180 e evita injeção de fórmulas', () => {
    expect(escapeCsvField('simples')).toBe('simples');
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('diz "oi"')).toBe('"diz ""oi"""');
    expect(escapeCsvField('linha\nnova')).toBe('"linha\nnova"');
    expect(escapeCsvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(escapeCsvField('@cmd')).toBe("'@cmd");
  });
});

describe('writeReports', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'job-hunter-out-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('cria a pasta de saída e grava .md e .csv', async () => {
    const out = join(dir, 'output');
    const files = await writeReports(jobs, meta, { outputDir: out });

    expect(files.map((f) => f.replace(out, ''))).toEqual([
      '/vagas-2026-12-14_090000.md',
      '/vagas-2026-12-14_090000.csv',
    ]);
    expect(readFileSync(files[0] ?? '', 'utf8')).toContain('# Vagas de estágio');
    expect(readFileSync(files[1] ?? '', 'utf8')).toContain('publicada_em');
  });

  it('gera apenas os formatos pedidos', async () => {
    await writeReports(jobs, meta, { outputDir: dir, formats: ['csv'], prefix: 'teste' });
    expect(readdirSync(dir)).toEqual(['teste-2026-12-14_090000.csv']);
  });
});
