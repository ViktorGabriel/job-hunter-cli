import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobRepository, crossSourceKey } from '../src/storage/database.js';
import { NOW, hoursAgo, makeJob } from './helpers/factories.js';

describe('JobRepository', () => {
  let repo: JobRepository;

  beforeEach(() => {
    repo = JobRepository.open(':memory:');
  });

  afterEach(() => {
    repo.close();
  });

  it('aplica as migrações', () => {
    expect(repo.schemaVersion).toBe(1);
    expect(repo.count()).toBe(0);
  });

  it('grava vagas novas e ignora as já vistas em execuções seguintes', () => {
    const a = makeJob({ title: 'Estágio Backend', company: 'A' });
    const b = makeJob({ title: 'Estágio Dados', company: 'B' });

    expect(repo.saveNew([a, b], NOW).map((j) => j.id)).toEqual([a.id, b.id]);
    expect(repo.saveNew([a, b], NOW)).toEqual([]);

    const c = makeJob({ title: 'Estágio Frontend', company: 'C' });
    expect(repo.saveNew([a, c], NOW).map((j) => j.id)).toEqual([c.id]);
    expect(repo.count()).toBe(3);
  });

  it('deduplica pela URL mesmo com id diferente', () => {
    const a = makeJob({ externalId: '1', url: 'https://x.com/vaga', company: 'A' });
    const b = makeJob({ externalId: '2', url: 'https://x.com/vaga', company: 'B', title: 'Outro título' });
    repo.saveNew([a], NOW);
    expect(repo.has(b)).toBe(true);
  });

  it('deduplica a mesma vaga publicada em fontes diferentes (empresa + título)', () => {
    const remotive = makeJob({ source: 'remotive', title: 'Software Engineering Intern', company: 'Globex' });
    const wwr = makeJob({ source: 'weworkremotely', title: 'Software  Engineering Intern', company: 'globex' });
    expect(repo.saveNew([remotive, wwr], NOW)).toHaveLength(1);
  });

  it('não funde vagas genéricas quando a empresa é desconhecida', () => {
    const a = makeJob({ source: 'github', title: 'Estágio em Desenvolvimento', company: 'Não informado' });
    const b = makeJob({ source: 'github', title: 'Estágio em Desenvolvimento', company: 'Não informado' });
    expect(crossSourceKey(a)).toBeNull();
    expect(repo.saveNew([a, b], NOW)).toHaveLength(2);
  });

  it('findUnseen não grava nada (modo dry-run)', () => {
    const job = makeJob();
    expect(repo.findUnseen([job, job])).toHaveLength(1);
    expect(repo.count()).toBe(0);
  });

  it('preserva todos os campos ao ler do banco', () => {
    const job = makeJob({ tags: ['Estágio', 'React'], description: 'desc', remote: false, dateEstimated: true });
    repo.saveNew([job], NOW);

    const [stored] = repo.list();
    expect(stored).toMatchObject({ ...job, firstSeenAt: NOW });
    expect(stored?.fingerprint).toBe('acme|estagio em desenvolvimento de software');
  });

  it('lista com filtros por fonte, data e limite', () => {
    repo.saveNew([makeJob({ source: 'github', title: 'G1', company: 'X' })], hoursAgo(72));
    repo.saveNew([makeJob({ source: 'github', title: 'G2', company: 'X' })], hoursAgo(1));
    repo.saveNew([makeJob({ source: 'remotive', title: 'R1', company: 'X' })], hoursAgo(2));

    expect(repo.list().map((j) => j.title)).toEqual(['G2', 'R1', 'G1']);
    expect(repo.list({ source: 'github' }).map((j) => j.title)).toEqual(['G2', 'G1']);
    expect(repo.list({ since: hoursAgo(24) }).map((j) => j.title)).toEqual(['G2', 'R1']);
    expect(repo.list({ limit: 1 }).map((j) => j.title)).toEqual(['G2']);
    expect(repo.countBySource()).toEqual({ github: 2, remotive: 1 });
  });

  it('remove registros antigos com prune', () => {
    repo.saveNew([makeJob({ title: 'Antiga', company: 'X' })], hoursAgo(24 * 40));
    repo.saveNew([makeJob({ title: 'Nova', company: 'X' })], hoursAgo(1));
    expect(repo.prune(hoursAgo(24 * 30))).toBe(1);
    expect(repo.list().map((j) => j.title)).toEqual(['Nova']);
  });
});

describe('JobRepository em arquivo', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'job-hunter-db-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('explica o problema quando o banco não pode ser aberto', () => {
    // Um arquivo comum no lugar do diretório pai torna o caminho inválido.
    const blocker = join(dir, 'arquivo');
    writeFileSync(blocker, '');
    expect(() => JobRepository.open(join(blocker, 'jobs.db'))).toThrow(
      /Não foi possível abrir o banco de histórico em .* permissão de escrita/,
    );
  });

  it('cria o diretório e persiste entre aberturas', () => {
    const path = join(dir, 'nested', 'jobs.db');
    const first = JobRepository.open(path);
    first.saveNew([makeJob()], NOW);
    first.close();

    expect(existsSync(path)).toBe(true);
    const second = JobRepository.open(path);
    expect(second.count()).toBe(1);
    expect(second.schemaVersion).toBe(1);
    second.close();
  });
});
