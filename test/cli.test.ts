import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProgram, main, type CliDeps } from '../src/cli/program.js';
import { createAllSources } from '../src/sources/index.js';
import { NOW } from './helpers/factories.js';
import { createMockHttp, fixture, jsonFixture } from './helpers/mock-http.js';

/** Respostas de todas as fontes reais, servidas a partir das fixtures. */
const routes = {
  'https://www.arbeitnow.com/api/job-board-api?page=2': jsonFixture('arbeitnow-page2.json'),
  'https://www.arbeitnow.com/api/job-board-api': jsonFixture('arbeitnow-page1.json'),
  'https://remotive.com/api/remote-jobs?category=software-dev': jsonFixture('remotive-software-dev.json'),
  'https://remotive.com/api/remote-jobs?category=data': { jobs: [] },
  'https://api.github.com/repos/frontendbr/vagas/issues': jsonFixture('github-issues.json'),
  'https://api.github.com/repos/': [],
  'https://weworkremotely.com/categories/remote-programming-jobs.rss': fixture('weworkremotely.rss'),
  'https://weworkremotely.com/': '<rss><channel></channel></rss>',
  'https://programathor.com.br/jobs': fixture('programathor.html'),
};

describe('CLI', () => {
  let dir: string;
  let out: string[];
  let err: string[];
  let deps: CliDeps;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'job-hunter-cli-'));
    out = [];
    err = [];
    deps = {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
      env: {},
      now: () => NOW,
      createHttp: () => createMockHttp(routes),
    };
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (...args: string[]) => main(['node', 'job-hunter', ...args], deps);
  const db = () => join(dir, 'jobs.db');
  const output = () => join(dir, 'output');
  // Sem códigos ANSI: no CI o picocolors ativa cores (CI=true).
  const stdoutText = () => stripVTControlCharacters(out.join(''));
  const stderrText = () => stripVTControlCharacters(err.join(''));

  it('search (comando padrão) coleta todas as fontes e gera relatórios', async () => {
    const code = await run('--db', db(), '--output', output());

    expect(code).toBe(0);
    const text = stdoutText();
    expect(text).toContain('Buscando estágios das últimas 48h');
    expect(text).toMatch(/✨ \d+ vagas novas/);
    // Vagas esperadas a partir das fixtures:
    expect(text).toContain('Werkstudent Software Engineering');
    expect(text).toContain('Data Analyst Intern');
    expect(text).toContain('Software Engineering Intern');
    expect(text).toContain('[Remoto] Estágio Front-end na Empresa Legal');
    expect(text).toContain('[BH] [Híbrido] Estágio em Desenvolvimento');
    expect(text).toContain('Estágio em Desenvolvimento Web');
    expect(text).not.toContain('Senior');
    expect(readdirSync(output()).sort()).toEqual(['vagas-2026-12-14_090000.csv', 'vagas-2026-12-14_090000.md']);
    expect(err).toEqual([]);
  });

  it('segunda execução não reporta vagas repetidas', async () => {
    await run('--db', db(), '--output', output());
    out = [];
    await run('search', '--db', db(), '--output', output(), '--format', 'md');
    expect(stdoutText()).toContain('✨ 0 vagas novas');
  });

  it('respeita --sources, --hours, --location e --dry-run', async () => {
    await run('search', '-s', 'github', '-H', '24', '-l', 'bh', '--dry-run', '--db', db(), '-o', output(), '-f', 'csv');
    const text = stdoutText();
    expect(text).toContain('em: GitHub (vagas BR)');
    expect(text).toContain('✨ 1 vaga nova (dry-run');
    expect(text).toContain('[BH] [Híbrido] Estágio em Desenvolvimento');

    const csvFile = readdirSync(output())[0] ?? '';
    expect(csvFile).toMatch(/\.csv$/);
    expect(readFileSync(join(output(), csvFile), 'utf8')).toContain('[BH] [Híbrido] Estágio em Desenvolvimento');

    out = [];
    await run('history', '--db', db());
    expect(stdoutText()).toContain('Histórico: 0 vagas registradas');
  });

  it('history lista vagas gravadas', async () => {
    await run('search', '--db', db(), '-o', output(), '-f', 'md');
    out = [];
    await run('history', '--db', db(), '-n', '2', '-s', 'github');
    const text = stdoutText();
    expect(text).toMatch(/Histórico: \d+ vagas registradas/);
    expect(text).toContain('GitHub:');
    expect(text.match(/https:\/\/github\.com/g)).toHaveLength(2);
  });

  it('prune remove vagas antigas', async () => {
    await run('search', '--db', db(), '-o', output(), '-f', 'md');
    out = [];
    await run('prune', '--days', '1', '--db', db());
    expect(stdoutText()).toContain('0 vagas removidas');

    out = [];
    deps = { ...deps, now: () => new Date(NOW.getTime() + 40 * 24 * 60 * 60 * 1000) };
    await run('prune', '--days', '30', '--db', db());
    expect(stdoutText()).toMatch(/[1-9]\d* vagas removidas/);
  });

  it('sources lista as fontes disponíveis', async () => {
    await run('sources');
    const text = stdoutText();
    for (const id of ['arbeitnow', 'remotive', 'github', 'weworkremotely', 'programathor']) {
      expect(text).toContain(id);
    }
  });

  it('retorna código 1 quando todas as fontes falham', async () => {
    deps = { ...deps, createHttp: () => createMockHttp({ 'https://': new Error('offline') }) };
    const code = await run('--db', db(), '-o', output(), '-f', 'md');
    expect(code).toBe(1);
    expect(stderrText()).toContain('Todas as fontes falharam');
  });

  it('usa variáveis de ambiente como padrão', async () => {
    deps = { ...deps, env: { JOB_HUNTER_DB: db(), JOB_HUNTER_OUTPUT: output(), JOB_HUNTER_HOURS: '24' } };
    await run('-s', 'remotive');
    expect(stdoutText()).toContain('últimas 24h');
    expect(readdirSync(output())).toHaveLength(2);
  });

  it('passa GITHUB_TOKEN e --github-repos para a fonte do GitHub', async () => {
    const http = createMockHttp({ 'https://api.github.com/': [] });
    deps = {
      ...deps,
      env: { GITHUB_TOKEN: 'secret' },
      createHttp: () => http,
      createSources: (options) => createAllSources(options),
    };
    await run('-s', 'github', '--github-repos', 'foo/vagas,bar/vagas', '--db', db(), '-o', output(), '-f', 'md');
    expect(http.calls.map((c) => c.url.split('?')[0])).toEqual([
      'https://api.github.com/repos/foo/vagas/issues',
      'https://api.github.com/repos/bar/vagas/issues',
    ]);
    expect(http.calls[0]?.options?.headers?.['authorization']).toBe('Bearer secret');
  });

  it.each([
    [['--hours', '0'], '--hours deve ser um inteiro'],
    [['--hours', 'abc'], '--hours deve ser um inteiro'],
    [['--sources', 'linkedin'], 'Fonte(s) inválida(s): linkedin'],
    [['--format', 'pdf'], 'Formato(s) inválido(s): pdf'],
    [['--location', 'sp'], "Allowed choices are remote, bh, both"],
    [['--csv-delimiter', '::'], 'O delimitador deve ser um único caractere'],
  ])('valida argumentos inválidos: %j', async (args, message) => {
    const program = buildProgram(deps).exitOverride();
    for (const command of program.commands) command.exitOverride();
    await expect(program.parseAsync(['node', 'job-hunter', 'search', ...args])).rejects.toThrow();
    expect(stderrText()).toContain(message);
  });
});
