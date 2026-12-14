import { dedupeJobs, filterJobs, type FilterStats } from './filters.js';
import { writeReports, type ReportFormat } from './reports/index.js';
import type { SourceRunSummary } from './reports/format.js';
import { describeError } from './sources/shared.js';
import type { JobRepository } from './storage/database.js';
import type { HttpClient, Job, JobSource, LocationMode } from './types.js';

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

export const silentLogger: Logger = { info: () => {}, warn: () => {} };

export interface SearchOptions {
  readonly sources: readonly JobSource[];
  readonly http: HttpClient;
  readonly repository: JobRepository;
  readonly hours: number;
  readonly location: LocationMode;
  readonly outputDir: string;
  readonly formats: readonly ReportFormat[];
  readonly extraKeywords?: readonly string[];
  readonly now?: Date;
  /** Não grava no histórico (apenas consulta). */
  readonly dryRun?: boolean;
  /** Inclui no relatório vagas que já estavam no histórico. */
  readonly includeSeen?: boolean;
  readonly csvDelimiter?: string;
  readonly timeZone?: string;
  readonly signal?: AbortSignal;
  readonly logger?: Logger;
}

export interface SearchResult {
  readonly since: Date;
  readonly summaries: SourceRunSummary[];
  readonly stats: FilterStats;
  /** Vagas que passaram nos filtros (novas ou não). */
  readonly matched: Job[];
  /** Vagas que ainda não estavam no histórico. */
  readonly newJobs: Job[];
  /** Vagas incluídas no relatório. */
  readonly reported: Job[];
  readonly files: string[];
}

/** Busca em todas as fontes em paralelo; uma fonte com erro não derruba as demais. */
export async function collectJobs(
  sources: readonly JobSource[],
  context: { http: HttpClient; now: Date; since: Date; signal?: AbortSignal; logger: Logger },
): Promise<{ jobs: Job[]; summaries: SourceRunSummary[] }> {
  const results = await Promise.allSettled(
    sources.map((source) =>
      source.fetchJobs({
        http: context.http,
        now: context.now,
        since: context.since,
        ...(context.signal ? { signal: context.signal } : {}),
        warn: (message) => context.logger.warn(message),
      }),
    ),
  );

  const jobs: Job[] = [];
  const summaries: SourceRunSummary[] = results.map((result, index) => {
    const source = sources[index];
    if (!source) throw new Error('Índice de fonte inválido');
    if (result.status === 'fulfilled') {
      jobs.push(...result.value);
      return { id: source.id, name: source.name, fetched: result.value.length };
    }
    // A falha total da fonte vai para o resumo (CLI e relatório), não para o log.
    return { id: source.id, name: source.name, fetched: 0, error: describeError(result.reason) };
  });

  return { jobs, summaries };
}

export async function runSearch(options: SearchOptions): Promise<SearchResult> {
  const logger = options.logger ?? silentLogger;
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - options.hours * 60 * 60 * 1000);

  const { jobs, summaries } = await collectJobs(options.sources, {
    http: options.http,
    now,
    since,
    ...(options.signal ? { signal: options.signal } : {}),
    logger,
  });

  const { jobs: matched, stats } = filterJobs(dedupeJobs(jobs), {
    since,
    now,
    location: options.location,
    ...(options.extraKeywords ? { extraKeywords: options.extraKeywords } : {}),
  });

  const newJobs = options.dryRun
    ? options.repository.findUnseen(matched)
    : options.repository.saveNew(matched, now);
  const reported = options.includeSeen ? matched : newJobs;

  const files =
    options.formats.length === 0
      ? []
      : await writeReports(
          reported,
          {
            generatedAt: now,
            hours: options.hours,
            location: options.location,
            sources: summaries,
            ...(options.timeZone ? { timeZone: options.timeZone } : {}),
          },
          {
            outputDir: options.outputDir,
            formats: options.formats,
            ...(options.csvDelimiter ? { csv: { delimiter: options.csvDelimiter } } : {}),
          },
        );

  return { since, summaries, stats, matched, newJobs, reported, files };
}
