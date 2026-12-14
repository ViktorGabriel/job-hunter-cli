import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runSearch, type SearchOptions } from '../src/pipeline.js';
import { JobRepository } from '../src/storage/database.js';
import type { Job, JobSource } from '../src/types.js';
import { NOW, hoursAgo, makeJob } from './helpers/factories.js';
import { createMockHttp } from './helpers/mock-http.js';

const fakeSource = (id: JobSource['id'], jobs: Job[] | Error): JobSource => ({
  id,
  name: `Fake ${id}`,
  description: 'fonte falsa',
  fetchJobs: vi.fn(async () => {
    if (jobs instanceof Error) throw jobs;
    return jobs;
  }),
});

describe('runSearch (integração)', () => {
  let dir: string;
  let repository: JobRepository;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'job-hunter-pipeline-'));
    repository = JobRepository.open(join(dir, 'data', 'jobs.db'));
  });

  afterEach(() => {
    repository.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const baseOptions = (sources: JobSource[], extra: Partial<SearchOptions> = {}): SearchOptions => ({
    sources,
    http: createMockHttp({}),
    repository,
    hours: 24,
    location: 'both',
    outputDir: join(dir, 'output'),
    formats: ['md', 'csv'],
    now: NOW,
    ...extra,
  });

  const remoteIntern = makeJob({ source: 'remotive', title: 'Software Engineering Intern', company: 'Globex' });
  const bhIntern = makeJob({
    source: 'github',
    title: '[BH] Estágio em Dados',
    company: 'Acme',
    remote: false,
    location: 'BH',
  });
  const oldIntern = makeJob({ source: 'remotive', title: 'Data Intern', company: 'Old', postedAt: hoursAgo(30) });
  const senior = makeJob({ source: 'remotive', title: 'Senior Developer', company: 'X' });
  const spIntern = makeJob({ source: 'github', title: 'Estágio Frontend', company: 'Y', remote: false, location: 'São Paulo' });

  it('filtra, grava histórico e gera relatórios; na segunda execução não repete vagas', async () => {
    const sources = [
      fakeSource('remotive', [remoteIntern, oldIntern, senior]),
      fakeSource('github', [bhIntern, spIntern]),
    ];

    const first = await runSearch(baseOptions(sources));

    expect(first.newJobs.map((j) => j.id).sort()).toEqual([bhIntern.id, remoteIntern.id].sort());
    expect(first.stats).toMatchObject({ total: 5, notRecent: 1, notInternship: 1, outOfLocation: 1, kept: 2 });
    expect(first.summaries).toEqual([
      { id: 'remotive', name: 'Fake remotive', fetched: 3 },
      { id: 'github', name: 'Fake github', fetched: 2 },
    ]);
    expect(first.since).toEqual(hoursAgo(24));
    expect(repository.count()).toBe(2);

    expect(first.files).toHaveLength(2);
    const md = readFileSync(first.files[0] ?? '', 'utf8');
    expect(md).toContain('Software Engineering Intern');
    expect(md).toContain('Estágio em Dados');
    expect(md).not.toContain('Senior Developer');

    const second = await runSearch(baseOptions(sources, { now: new Date(NOW.getTime() + 60_000) }));
    expect(second.matched).toHaveLength(2);
    expect(second.newJobs).toEqual([]);
    expect(second.reported).toEqual([]);
    expect(readdirSync(join(dir, 'output'))).toHaveLength(4);
  });

  it('com includeSeen o relatório inclui vagas já vistas', async () => {
    const sources = [fakeSource('remotive', [remoteIntern])];
    await runSearch(baseOptions(sources));
    const again = await runSearch(baseOptions(sources, { includeSeen: true, formats: [] }));
    expect(again.newJobs).toEqual([]);
    expect(again.reported.map((j) => j.id)).toEqual([remoteIntern.id]);
    expect(again.files).toEqual([]);
  });

  it('dry-run não altera o histórico', async () => {
    const result = await runSearch(baseOptions([fakeSource('remotive', [remoteIntern])], { dryRun: true }));
    expect(result.newJobs).toHaveLength(1);
    expect(repository.count()).toBe(0);
  });

  it('continua quando uma fonte falha e registra o erro no resumo', async () => {
    const warn = vi.fn();
    const result = await runSearch(
      baseOptions([fakeSource('arbeitnow', new Error('HTTP 500')), fakeSource('remotive', [remoteIntern])], {
        logger: { info: vi.fn(), warn },
      }),
    );

    expect(result.newJobs).toHaveLength(1);
    expect(result.summaries[0]).toEqual({ id: 'arbeitnow', name: 'Fake arbeitnow', fetched: 0, error: 'HTTP 500' });
    expect(warn).not.toHaveBeenCalled(); // o erro vai para o resumo, sem log duplicado
    expect(readFileSync(result.files[0] ?? '', 'utf8')).toContain('⚠️ HTTP 500');
  });

  it('remove duplicatas entre fontes no mesmo lote', async () => {
    const dup = makeJob({ source: 'weworkremotely', title: 'Software Engineering Intern', company: 'Globex' });
    const result = await runSearch(
      baseOptions([fakeSource('remotive', [remoteIntern]), fakeSource('weworkremotely', [dup])]),
    );
    expect(result.newJobs).toHaveLength(1);
  });

  it('repassa avisos de falhas parciais das fontes ao logger', async () => {
    const warn = vi.fn();
    const partial: JobSource = {
      ...fakeSource('remotive', []),
      fetchJobs: async (ctx) => {
        ctx.warn?.('feed X indisponível');
        return [remoteIntern];
      },
    };
    const result = await runSearch(baseOptions([partial], { logger: { info: vi.fn(), warn } }));
    expect(warn).toHaveBeenCalledWith('feed X indisponível');
    expect(result.newJobs).toHaveLength(1);
  });

  it('repassa now, since e o aviso às fontes', async () => {
    const source = fakeSource('remotive', []);
    await runSearch(baseOptions([source], { hours: 48 }));
    expect(source.fetchJobs).toHaveBeenCalledWith(
      expect.objectContaining({ now: NOW, since: hoursAgo(48), warn: expect.any(Function) }),
    );
  });

  it('aceita palavras-chave extras de área', async () => {
    const robotics = makeJob({ title: 'Estágio em Robótica', company: 'Bots' });
    const without = await runSearch(baseOptions([fakeSource('remotive', [robotics])], { dryRun: true }));
    const withKeyword = await runSearch(
      baseOptions([fakeSource('remotive', [robotics])], { dryRun: true, extraKeywords: ['robótica'] }),
    );
    expect(without.newJobs).toHaveLength(0);
    expect(withKeyword.newJobs).toHaveLength(1);
  });
});
