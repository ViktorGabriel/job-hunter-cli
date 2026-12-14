import type { Job } from '../../src/types.js';

export const NOW = new Date('2026-12-14T12:00:00.000Z');

export const hoursAgo = (hours: number, from: Date = NOW): Date =>
  new Date(from.getTime() - hours * 60 * 60 * 1000);

let counter = 0;

export function makeJob(overrides: Partial<Job> = {}): Job {
  counter++;
  const source = overrides.source ?? 'remotive';
  const externalId = overrides.externalId ?? `ext-${counter}`;
  return {
    id: `${source}:${externalId}`,
    source,
    externalId,
    title: 'Estágio em Desenvolvimento de Software',
    company: 'Acme',
    location: 'Remoto',
    remote: true,
    url: `https://example.com/jobs/${source}/${externalId}`,
    postedAt: hoursAgo(2),
    dateEstimated: false,
    tags: [],
    description: '',
    ...overrides,
  };
}
