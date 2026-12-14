import { z } from 'zod';
import type { FetchContext, Job, JobSource } from '../types.js';
import { buildJob } from './shared.js';

const API_URL = 'https://www.arbeitnow.com/api/job-board-api';

const jobSchema = z.object({
  slug: z.string(),
  company_name: z.string().default(''),
  title: z.string(),
  description: z.string().default(''),
  remote: z.boolean().default(false),
  url: z.string(),
  tags: z.array(z.string()).default([]),
  job_types: z.array(z.string()).default([]),
  location: z.string().default(''),
  created_at: z.number(),
});

const responseSchema = z.object({
  data: z.array(z.unknown()),
  links: z.object({ next: z.string().nullable().optional() }).optional(),
});

export interface ArbeitnowOptions {
  readonly maxPages?: number;
}

/** Arbeitnow: API pública gratuita, foco em Europa e vagas remotas. */
export function createArbeitnowSource(options: ArbeitnowOptions = {}): JobSource {
  const maxPages = options.maxPages ?? 3;

  return {
    id: 'arbeitnow',
    name: 'Arbeitnow',
    description: 'API pública (arbeitnow.com) — vagas remotas e na Europa',
    async fetchJobs(context: FetchContext): Promise<Job[]> {
      const jobs: Job[] = [];
      let url: string | null = API_URL;

      for (let page = 1; url && page <= maxPages; page++) {
        const raw = await context.http.getJson(url, context.signal ? { signal: context.signal } : {});
        const parsed = responseSchema.parse(raw);
        let oldest = Number.POSITIVE_INFINITY;

        for (const item of parsed.data) {
          const result = jobSchema.safeParse(item);
          if (!result.success) continue;
          const data = result.data;
          const postedAt = new Date(data.created_at * 1000);
          oldest = Math.min(oldest, postedAt.getTime());
          jobs.push(
            buildJob('arbeitnow', {
              externalId: data.slug,
              title: data.title,
              company: data.company_name,
              location: data.location,
              remote: data.remote,
              url: data.url,
              postedAt,
              tags: [...data.tags, ...data.job_types],
              descriptionHtml: data.description,
            }),
          );
        }

        // As páginas vêm das mais novas para as mais antigas: pare quando passar da janela.
        if (parsed.data.length === 0 || oldest < context.since.getTime()) break;
        url = parsed.links?.next ?? null;
      }

      return jobs;
    },
  };
}
