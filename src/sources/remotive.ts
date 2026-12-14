import { z } from 'zod';
import type { FetchContext, Job, JobSource } from '../types.js';
import { parseDate } from '../utils/text.js';
import { buildJob, collectSettled } from './shared.js';

const API_URL = 'https://remotive.com/api/remote-jobs';

/** Categorias da Remotive relevantes para Desenvolvimento e Dados. */
export const REMOTIVE_CATEGORIES: readonly string[] = ['software-dev', 'data'];

const jobSchema = z.object({
  id: z.union([z.number(), z.string()]),
  url: z.string(),
  title: z.string(),
  company_name: z.string().default(''),
  category: z.string().default(''),
  tags: z.array(z.string()).default([]),
  job_type: z.string().default(''),
  publication_date: z.string(),
  candidate_required_location: z.string().default(''),
  description: z.string().default(''),
});

const responseSchema = z.object({ jobs: z.array(z.unknown()) });

/** A Remotive publica datas sem fuso horário; tratamos como UTC. */
function parseRemotiveDate(value: string): Date | null {
  const hasZone = /(z|[+-]\d{2}:?\d{2})$/i.test(value);
  return parseDate(hasZone ? value : `${value}Z`);
}

export interface RemotiveOptions {
  readonly categories?: readonly string[];
}

/** Remotive: API pública de vagas 100% remotas. */
export function createRemotiveSource(options: RemotiveOptions = {}): JobSource {
  const categories = options.categories ?? REMOTIVE_CATEGORIES;

  return {
    id: 'remotive',
    name: 'Remotive',
    description: 'API pública (remotive.com) — vagas 100% remotas',
    async fetchJobs(context: FetchContext): Promise<Job[]> {
      const fetchCategory = async (category: string): Promise<Job[]> => {
        const url = `${API_URL}?category=${encodeURIComponent(category)}`;
        const raw = await context.http.getJson(url, context.signal ? { signal: context.signal } : {});
        const jobs: Job[] = [];
        for (const item of responseSchema.parse(raw).jobs) {
          const result = jobSchema.safeParse(item);
          if (!result.success) continue;
          const data = result.data;
          const postedAt = parseRemotiveDate(data.publication_date);
          if (!postedAt) continue;
          jobs.push(
            buildJob('remotive', {
              externalId: String(data.id),
              title: data.title,
              company: data.company_name,
              location: data.candidate_required_location || 'Remote',
              remote: true,
              url: data.url,
              postedAt,
              // job_type "internship" vira tag para ser reconhecido pelo filtro de estágio.
              tags: [...data.tags, data.category, data.job_type],
              descriptionHtml: data.description,
            }),
          );
        }
        return jobs;
      };

      return collectSettled(
        categories.map((category) => () => fetchCategory(category)),
        (index) => `Remotive (${categories[index] ?? '?'})`,
        context.warn,
      );
    },
  };
}
