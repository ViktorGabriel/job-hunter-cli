import { z } from 'zod';
import { DEFAULT_GITHUB_REPOS } from '../config.js';
import type { FetchContext, Job, JobSource } from '../types.js';
import { parseDate } from '../utils/text.js';
import { buildJob, collectSettled } from './shared.js';

const API_BASE = 'https://api.github.com';

const issueSchema = z.object({
  id: z.number(),
  number: z.number(),
  html_url: z.string(),
  title: z.string(),
  body: z.string().nullable().default(''),
  created_at: z.string(),
  labels: z
    .array(z.union([z.string(), z.object({ name: z.string().nullable().optional() })]))
    .default([]),
  pull_request: z.unknown().optional(),
});

const REMOTE_HINT = /remot|home[ -]?office|anywhere/i;

/** Extrai os marcadores entre colchetes do título, ex.: "[Remoto] [BH] ..." */
export function extractBracketTags(title: string): string[] {
  return [...title.matchAll(/\[([^\]]+)\]/g)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}

/** Tenta extrair a empresa de títulos como "Estágio Front-end na Empresa X". */
export function extractCompany(title: string): string {
  const clean = title.replace(/\[[^\]]*\]/g, '').trim();
  const match = /\s(?:na|no|@|at|em)\s+([^@|()]+?)\s*$/i.exec(clean);
  const candidate = match?.[1]?.trim() ?? '';
  // Evita confundir área ("em Desenvolvimento") ou local ("em Belo Horizonte") com empresa.
  const notACompany =
    /^(desenvolvimento|dados|engenharia|software|ti|tecnologia|remoto|home ?office|h[ií]brido|belo horizonte|bh|mg|s[aã]o paulo|sp|rio de janeiro|rj)\b/i;
  if (!candidate || notACompany.test(candidate)) return '';
  return candidate;
}

export interface GithubOptions {
  readonly repos?: readonly string[];
  readonly token?: string | undefined;
}

/**
 * Substitui o extinto GitHub Jobs: lê vagas publicadas como issues nos
 * repositórios da comunidade brasileira (ex.: frontendbr/vagas).
 */
export function createGithubSource(options: GithubOptions = {}): JobSource {
  const repos = options.repos ?? DEFAULT_GITHUB_REPOS;
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  if (options.token) headers['authorization'] = `Bearer ${options.token}`;

  return {
    id: 'github',
    name: 'GitHub (vagas BR)',
    description: `Issues de vagas em repositórios da comunidade: ${repos.join(', ')}`,
    async fetchJobs(context: FetchContext): Promise<Job[]> {
      const fetchRepo = async (repo: string): Promise<Job[]> => {
        const params = new URLSearchParams({
          state: 'open',
          sort: 'created',
          direction: 'desc',
          per_page: '100',
          since: context.since.toISOString(),
        });
        const url = `${API_BASE}/repos/${repo}/issues?${params.toString()}`;
        const raw = await context.http.getJson(url, context.signal ? { headers, signal: context.signal } : { headers });
        const jobs: Job[] = [];

        for (const item of z.array(z.unknown()).parse(raw)) {
          const result = issueSchema.safeParse(item);
          if (!result.success || result.data.pull_request !== undefined) continue;
          const issue = result.data;
          const postedAt = parseDate(issue.created_at);
          if (!postedAt) continue;

          const labels = issue.labels
            .map((label) => (typeof label === 'string' ? label : (label.name ?? '')))
            .filter(Boolean);
          const brackets = extractBracketTags(issue.title);
          const hints = [...labels, ...brackets, issue.title].join(' ');

          jobs.push(
            buildJob('github', {
              externalId: `${repo}#${issue.number}`,
              title: issue.title,
              company: extractCompany(issue.title),
              location: brackets.join(', '),
              remote: REMOTE_HINT.test(hints),
              url: issue.html_url,
              postedAt,
              tags: [...labels, repo],
              descriptionHtml: issue.body ?? '',
            }),
          );
        }
        return jobs;
      };

      return collectSettled(
        repos.map((repo) => () => fetchRepo(repo)),
        (index) => `GitHub (${repos[index] ?? '?'})`,
        context.warn,
      );
    },
  };
}
