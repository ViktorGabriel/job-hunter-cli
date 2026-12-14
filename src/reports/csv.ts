import { isRemote } from '../filters.js';
import type { Job } from '../types.js';
import { SOURCE_LABELS, sortJobs } from './format.js';

export const CSV_HEADERS = [
  'publicada_em',
  'data_estimada',
  'titulo',
  'empresa',
  'local',
  'remoto',
  'fonte',
  'url',
  'tags',
] as const;

export interface CsvOptions {
  readonly delimiter?: string;
  /** Adiciona BOM UTF-8 para o Excel reconhecer acentos. */
  readonly bom?: boolean;
}

/**
 * Escapa um campo conforme RFC 4180 e neutraliza fórmulas
 * (CSV injection) iniciadas por =, +, -, @, tab ou CR.
 */
export function escapeCsvField(value: string, delimiter = ','): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  const mustQuote = safe.includes(delimiter) || /["\r\n]/.test(safe) || safe !== safe.trim();
  return mustQuote ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function renderCsv(jobs: readonly Job[], options: CsvOptions = {}): string {
  const delimiter = options.delimiter ?? ',';
  const row = (fields: readonly string[]): string => fields.map((f) => escapeCsvField(f, delimiter)).join(delimiter);

  const lines = [row(CSV_HEADERS)];
  for (const job of sortJobs(jobs)) {
    lines.push(
      row([
        job.postedAt.toISOString(),
        job.dateEstimated ? 'sim' : 'nao',
        job.title,
        job.company,
        job.location,
        isRemote(job) ? 'sim' : 'nao',
        SOURCE_LABELS[job.source],
        job.url,
        job.tags.join('; '),
      ]),
    );
  }
  return `${options.bom === false ? '' : '﻿'}${lines.join('\r\n')}\r\n`;
}
