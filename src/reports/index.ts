import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Job } from '../types.js';
import { renderCsv, type CsvOptions } from './csv.js';
import { DEFAULT_TIME_ZONE, fileTimestamp, type ReportMeta } from './format.js';
import { renderMarkdown } from './markdown.js';

export const REPORT_FORMATS = ['md', 'csv'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export function isReportFormat(value: string): value is ReportFormat {
  return (REPORT_FORMATS as readonly string[]).includes(value);
}

export interface WriteReportsOptions {
  readonly outputDir: string;
  readonly formats?: readonly ReportFormat[];
  readonly csv?: CsvOptions;
  /** Prefixo do nome dos arquivos (padrão: "vagas"). */
  readonly prefix?: string;
}

/** Gera os relatórios na pasta de saída e retorna os caminhos absolutos criados. */
export async function writeReports(
  jobs: readonly Job[],
  meta: ReportMeta,
  options: WriteReportsOptions,
): Promise<string[]> {
  const formats = options.formats ?? REPORT_FORMATS;
  const dir = resolve(options.outputDir);
  await mkdir(dir, { recursive: true });

  const base = `${options.prefix ?? 'vagas'}-${fileTimestamp(meta.generatedAt, meta.timeZone ?? DEFAULT_TIME_ZONE)}`;
  const written: string[] = [];

  for (const format of formats) {
    const path = join(dir, `${base}.${format}`);
    const content = format === 'md' ? renderMarkdown(jobs, meta) : renderCsv(jobs, options.csv);
    await writeFile(path, content, 'utf8');
    written.push(path);
  }
  return written;
}

export { CSV_HEADERS, escapeCsvField, renderCsv } from './csv.js';
export { escapeMarkdownCell, renderMarkdown } from './markdown.js';
export type { ReportMeta, SourceRunSummary } from './format.js';
