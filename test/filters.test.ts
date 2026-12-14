import { describe, expect, it } from 'vitest';
import {
  dedupeJobs,
  filterJobs,
  isBeloHorizonte,
  isInternship,
  isRecent,
  isRemote,
  matchesArea,
  matchesLocation,
} from '../src/filters.js';
import { NOW, hoursAgo, makeJob } from './helpers/factories.js';

describe('isInternship', () => {
  it.each([
    'Estágio em Desenvolvimento',
    'ESTAGIÁRIO(A) de Dados',
    'Estagiária Front-end',
    'Software Engineering Intern',
    'Internship - Data Science',
    'Praktikum Softwareentwicklung (m/w/d)',
    'Werkstudent Data Engineering',
  ])('reconhece "%s" como estágio', (title) => {
    expect(isInternship(makeJob({ title }))).toBe(true);
  });

  it.each(['Desenvolvedor Pleno', 'Internal Tools Engineer', 'International Sales Manager', 'Senior Data Engineer'])(
    'rejeita "%s"',
    (title) => {
      expect(isInternship(makeJob({ title }))).toBe(false);
    },
  );

  it('considera as tags/labels da vaga', () => {
    expect(isInternship(makeJob({ title: 'Desenvolvedor Python', tags: ['Estágio', 'Remoto'] }))).toBe(true);
  });
});

describe('matchesArea', () => {
  it.each([
    'Estágio em Desenvolvimento Web',
    'Estágio em Engenharia de Software',
    'Estágio em Dados',
    'Data Analyst Intern',
    'Backend Developer Intern',
    'Estágio Full Stack',
    'Estágio em Ciência de Dados',
    'Estágio C# .NET',
    'Machine Learning Intern',
  ])('aceita "%s"', (title) => {
    expect(matchesArea(makeJob({ title }))).toBe(true);
  });

  it.each(['Estágio em Marketing', 'Data Entry Intern', 'Estágio em Engenharia Civil', 'Estágio em Recursos Humanos'])(
    'rejeita "%s"',
    (title) => {
      expect(matchesArea(makeJob({ title }))).toBe(false);
    },
  );

  it('não confunde "legal" (adjetivo) com área jurídica', () => {
    expect(matchesArea(makeJob({ title: '[Remoto] Estágio Front-end na Empresa Legal' }))).toBe(true);
  });

  it('mantém vagas de software mesmo com termo ambíguo no título', () => {
    expect(matchesArea(makeJob({ title: 'Estágio Desenvolvimento de Software - Marketing Tech' }))).toBe(true);
  });

  it('aceita palavras-chave extras informadas pelo usuário', () => {
    const job = makeJob({ title: 'Estágio em Robótica' });
    expect(matchesArea(job)).toBe(false);
    expect(matchesArea(job, ['robótica'])).toBe(true);
  });
});

describe('localização', () => {
  it('detecta vagas remotas pela flag, local, título ou tags', () => {
    expect(isRemote(makeJob({ remote: true, location: 'São Paulo' }))).toBe(true);
    expect(isRemote(makeJob({ remote: false, location: '100% Remoto' }))).toBe(true);
    expect(isRemote(makeJob({ remote: false, location: '', title: '[Home Office] Estágio' }))).toBe(true);
    expect(isRemote(makeJob({ remote: false, location: '', tags: ['Remote'] }))).toBe(true);
    expect(isRemote(makeJob({ remote: false, location: 'São Paulo, SP' }))).toBe(false);
  });

  it('detecta Belo Horizonte e região', () => {
    expect(isBeloHorizonte(makeJob({ location: 'Belo Horizonte - MG' }))).toBe(true);
    expect(isBeloHorizonte(makeJob({ location: '', title: '[BH] Estágio Dev' }))).toBe(true);
    expect(isBeloHorizonte(makeJob({ location: 'Nova Lima' }))).toBe(true);
    expect(isBeloHorizonte(makeJob({ location: 'Minas Gerais, Brasil' }))).toBe(true);
    expect(isBeloHorizonte(makeJob({ location: 'Curitiba - PR' }))).toBe(false);
  });

  it('respeita o modo de localização', () => {
    const remote = makeJob({ remote: true, location: 'Remote' });
    const bh = makeJob({ remote: false, location: 'Belo Horizonte' });
    const sp = makeJob({ remote: false, location: 'São Paulo' });
    expect([remote, bh, sp].map((j) => matchesLocation(j, 'both'))).toEqual([true, true, false]);
    expect([remote, bh, sp].map((j) => matchesLocation(j, 'remote'))).toEqual([true, false, false]);
    expect([remote, bh, sp].map((j) => matchesLocation(j, 'bh'))).toEqual([false, true, false]);
  });
});

describe('isRecent', () => {
  const since24 = hoursAgo(24);

  it('aceita vagas dentro da janela', () => {
    expect(isRecent(makeJob({ postedAt: hoursAgo(1) }), since24, NOW)).toBe(true);
    expect(isRecent(makeJob({ postedAt: hoursAgo(24) }), since24, NOW)).toBe(true);
  });

  it('rejeita vagas antigas, datas inválidas e datas muito no futuro', () => {
    expect(isRecent(makeJob({ postedAt: hoursAgo(25) }), since24, NOW)).toBe(false);
    expect(isRecent(makeJob({ postedAt: new Date('invalid') }), since24, NOW)).toBe(false);
    expect(isRecent(makeJob({ postedAt: hoursAgo(-5) }), since24, NOW)).toBe(false);
  });
});

describe('filterJobs', () => {
  it('aplica todos os filtros e contabiliza os descartes', () => {
    const jobs = [
      makeJob({ title: 'Estágio Desenvolvedor Backend' }),
      makeJob({ title: 'Estágio em Dados', postedAt: hoursAgo(100) }),
      makeJob({ title: 'Desenvolvedor Sênior' }),
      makeJob({ title: 'Estágio em Marketing' }),
      makeJob({ title: 'Estágio Frontend', remote: false, location: 'Recife - PE' }),
      makeJob({ title: 'Estágio Frontend', remote: false, location: 'Belo Horizonte - MG' }),
    ];

    const { jobs: kept, stats } = filterJobs(jobs, { since: hoursAgo(48), now: NOW, location: 'both' });

    expect(kept.map((j) => j.title)).toEqual(['Estágio Desenvolvedor Backend', 'Estágio Frontend']);
    expect(stats).toEqual({
      total: 6,
      notRecent: 1,
      notInternship: 1,
      outOfArea: 1,
      outOfLocation: 1,
      kept: 2,
    });
  });
});

describe('dedupeJobs', () => {
  it('remove repetidas por id ou URL preservando a ordem', () => {
    const a = makeJob({ externalId: 'a', url: 'https://x/1' });
    const b = makeJob({ externalId: 'b', url: 'https://x/1' });
    const c = makeJob({ externalId: 'c', url: 'https://x/2' });
    expect(dedupeJobs([a, a, b, c]).map((j) => j.externalId)).toEqual(['a', 'c']);
  });
});
