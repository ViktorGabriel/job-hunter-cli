import { describe, expect, it, vi } from 'vitest';
import { createAllSources, selectSources } from '../src/sources/index.js';
import { createArbeitnowSource } from '../src/sources/arbeitnow.js';
import { createGithubSource, extractBracketTags, extractCompany } from '../src/sources/github.js';
import { createProgramathorSource, parseProgramathorHtml } from '../src/sources/programathor.js';
import { createRemotiveSource } from '../src/sources/remotive.js';
import { createWeWorkRemotelySource, parseRssFeed } from '../src/sources/rss.js';
import type { FetchContext, HttpClient } from '../src/types.js';
import { NOW, hoursAgo } from './helpers/factories.js';
import { createMockHttp, fixture, jsonFixture } from './helpers/mock-http.js';

const context = (http: HttpClient, extra: Partial<FetchContext> = {}): FetchContext => ({
  http,
  now: NOW,
  since: hoursAgo(48),
  ...extra,
});

describe('Arbeitnow', () => {
  it('normaliza as vagas e ignora itens inválidos', async () => {
    const http = createMockHttp({
      'https://www.arbeitnow.com/api/job-board-api?page=2': jsonFixture('arbeitnow-page2.json'),
      'https://www.arbeitnow.com/api/job-board-api': jsonFixture('arbeitnow-page1.json'),
    });

    const jobs = await createArbeitnowSource().fetchJobs(context(http));

    expect(jobs).toHaveLength(4);
    const first = jobs[0];
    expect(first).toMatchObject({
      id: 'arbeitnow:werkstudent-software-engineering-berlin-123',
      source: 'arbeitnow',
      company: 'Tech GmbH',
      location: 'Berlin',
      remote: true,
      description: 'Wir suchen dich!',
      dateEstimated: false,
    });
    expect(first?.tags).toEqual(['Software Development', 'Werkstudent']);
    expect(first?.postedAt.toISOString()).toBe(hoursAgo(3).toISOString());
  });

  it('para de paginar quando as vagas ficam mais antigas que a janela', async () => {
    const http = createMockHttp({
      'https://www.arbeitnow.com/api/job-board-api?page=2': jsonFixture('arbeitnow-page2.json'),
      'https://www.arbeitnow.com/api/job-board-api': jsonFixture('arbeitnow-page1.json'),
    });

    // Janela de 24h: a página 1 já contém uma vaga de 30h atrás.
    await createArbeitnowSource().fetchJobs(context(http, { since: hoursAgo(24) }));
    expect(http.calls).toHaveLength(1);
  });

  it('respeita o limite de páginas', async () => {
    const http = createMockHttp({
      'https://www.arbeitnow.com/api/job-board-api?page=2': jsonFixture('arbeitnow-page2.json'),
      'https://www.arbeitnow.com/api/job-board-api': jsonFixture('arbeitnow-page1.json'),
    });
    await createArbeitnowSource({ maxPages: 2 }).fetchJobs(context(http, { since: hoursAgo(1000) }));
    expect(http.calls.map((c) => c.url)).toEqual([
      'https://www.arbeitnow.com/api/job-board-api',
      'https://www.arbeitnow.com/api/job-board-api?page=2',
    ]);
  });

  it('falha com mensagem clara quando o formato da resposta muda', async () => {
    const http = createMockHttp({ 'https://www.arbeitnow.com': { unexpected: true } });
    await expect(createArbeitnowSource().fetchJobs(context(http))).rejects.toThrow();
  });
});

describe('Remotive', () => {
  it('consulta as categorias de dev e dados e trata datas sem fuso como UTC', async () => {
    const http = createMockHttp({
      'https://remotive.com/api/remote-jobs?category=software-dev': jsonFixture('remotive-software-dev.json'),
      'https://remotive.com/api/remote-jobs?category=data': { jobs: [] },
    });

    const jobs = await createRemotiveSource().fetchJobs(context(http));

    expect(http.calls.map((c) => c.url)).toEqual([
      'https://remotive.com/api/remote-jobs?category=software-dev',
      'https://remotive.com/api/remote-jobs?category=data',
    ]);
    expect(jobs.map((j) => j.id)).toEqual(['remotive:1901', 'remotive:1902']);
    expect(jobs[0]).toMatchObject({ remote: true, location: 'Worldwide', company: 'Remote Inc' });
    expect(jobs[0]?.tags).toContain('internship');
    expect(jobs[0]?.postedAt.toISOString()).toBe(hoursAgo(5).toISOString());
  });

  it('tolera falha parcial e emite aviso', async () => {
    const warn = vi.fn();
    const http = createMockHttp({
      'https://remotive.com/api/remote-jobs?category=software-dev': jsonFixture('remotive-software-dev.json'),
      'https://remotive.com/api/remote-jobs?category=data': new Error('timeout'),
    });

    const jobs = await createRemotiveSource().fetchJobs(context(http, { warn }));

    expect(jobs).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith('Remotive (data): timeout');
  });

  it('lança um único erro (sem avisos duplicados) quando todas as requisições falham', async () => {
    const warn = vi.fn();
    const http = createMockHttp({ 'https://remotive.com': new Error('offline') });
    await expect(createRemotiveSource().fetchJobs(context(http, { warn }))).rejects.toThrow(/^offline$/);
    expect(warn).not.toHaveBeenCalled();
  });

  it('agrega mensagens distintas quando todas falham por motivos diferentes', async () => {
    const http = createMockHttp({
      'https://remotive.com/api/remote-jobs?category=software-dev': new Error('A'),
      'https://remotive.com/api/remote-jobs?category=data': new Error('B'),
    });
    await expect(createRemotiveSource().fetchJobs(context(http))).rejects.toThrow(/^A; B$/);
  });
});

describe('GitHub (repositórios de vagas)', () => {
  it('converte issues em vagas, ignora pull requests e envia o token', async () => {
    const http = createMockHttp({ 'https://api.github.com/repos/frontendbr/vagas/issues': jsonFixture('github-issues.json') });

    const jobs = await createGithubSource({ repos: ['frontendbr/vagas'], token: 'tkn' }).fetchJobs(context(http));

    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      id: 'github:frontendbr/vagas#42',
      company: 'Empresa Legal',
      location: 'Remoto',
      remote: true,
      url: 'https://github.com/frontendbr/vagas/issues/42',
    });
    expect(jobs[0]?.tags).toEqual(['Estágio', 'Remoto', 'frontendbr/vagas']);
    expect(jobs[1]).toMatchObject({ location: 'BH, Híbrido', remote: false, company: 'Não informado', description: '' });

    const call = http.calls[0];
    expect(call?.url).toContain('since=' + encodeURIComponent(hoursAgo(48).toISOString()));
    expect(call?.options?.headers?.['authorization']).toBe('Bearer tkn');
  });

  it('não envia Authorization sem token', async () => {
    const http = createMockHttp({ 'https://api.github.com': [] });
    await createGithubSource({ repos: ['a/b'] }).fetchJobs(context(http));
    expect(http.calls[0]?.options?.headers?.['authorization']).toBeUndefined();
  });

  it('extrai marcadores e empresa do título', () => {
    expect(extractBracketTags('[Remoto] [Júnior] Dev')).toEqual(['Remoto', 'Júnior']);
    expect(extractCompany('[Remoto] Estágio Backend na Acme Tech')).toBe('Acme Tech');
    expect(extractCompany('Data Intern @ Globex')).toBe('Globex');
    expect(extractCompany('Estágio em Desenvolvimento')).toBe('');
    expect(extractCompany('Estágio Frontend')).toBe('');
    expect(extractCompany('Estágio Dev em Belo Horizonte')).toBe('');
    expect(extractCompany('Estágio Backend no Remoto')).toBe('');
  });
});

describe('RSS / We Work Remotely', () => {
  it('faz o parse do feed RSS com Cheerio (modo XML)', () => {
    const items = parseRssFeed(fixture('weworkremotely.rss'));
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      title: 'Globex: Software Engineering Intern',
      link: 'https://weworkremotely.com/remote-jobs/globex-software-engineering-intern',
      categories: ['Programming'],
      extra: { region: 'Anywhere in the World', type: 'Internship' },
    });
    expect(items[0]?.pubDate?.toISOString()).toBe(hoursAgo(2).toISOString());
    expect(items[2]?.pubDate).toBeNull();
  });

  it('separa empresa e cargo e descarta itens incompletos', async () => {
    const feed = 'https://weworkremotely.com/categories/remote-programming-jobs.rss';
    const http = createMockHttp({ [feed]: fixture('weworkremotely.rss') });

    const jobs = await createWeWorkRemotelySource([feed]).fetchJobs(context(http));

    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      id: 'weworkremotely:globex-software-engineering-intern',
      title: 'Software Engineering Intern',
      company: 'Globex',
      location: 'Anywhere in the World',
      remote: true,
      description: 'Great internship for students.',
    });
    expect(jobs[0]?.tags).toEqual(['Programming', 'Internship']);
  });
});

describe('ProgramaThor (scraping)', () => {
  it('extrai título, empresa, local e tags dos cards', () => {
    const jobs = parseProgramathorHtml(fixture('programathor.html'), NOW);

    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      id: 'programathor:30101',
      title: 'Estágio em Desenvolvimento Web',
      company: 'Startup Mineira',
      location: 'Belo Horizonte',
      remote: false,
      url: 'https://programathor.com.br/jobs/30101-estagio-em-desenvolvimento-web',
      dateEstimated: true,
    });
    expect(jobs[0]?.postedAt).toEqual(NOW);
    expect(jobs[0]?.tags).toEqual(['Até R$ 1.500', 'Estagiário', 'Estágio', 'JavaScript', 'React']);
    expect(jobs[1]).toMatchObject({ remote: true, location: 'Remoto' });
  });

  it('avisa quando nenhuma vaga é encontrada (possível mudança de layout)', async () => {
    const warn = vi.fn();
    const http = createMockHttp({ 'https://programathor.com.br': '<html><body>vazio</body></html>' });
    const jobs = await createProgramathorSource().fetchJobs(context(http, { warn }));
    expect(jobs).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('registro de fontes', () => {
  it('cria todas as fontes e permite selecionar um subconjunto', () => {
    const all = createAllSources();
    expect(all.map((s) => s.id)).toEqual(['arbeitnow', 'remotive', 'github', 'weworkremotely', 'programathor']);
    expect(selectSources(all, ['github', 'remotive']).map((s) => s.id)).toEqual(['remotive', 'github']);
    expect(selectSources(all, [])).toHaveLength(5);
  });
});
