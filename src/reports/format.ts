import type { Job, LocationMode, SourceId } from '../types.js';

export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

export interface SourceRunSummary {
  readonly id: SourceId;
  readonly name: string;
  readonly fetched: number;
  readonly error?: string;
}

export interface ReportMeta {
  readonly generatedAt: Date;
  readonly hours: number;
  readonly location: LocationMode;
  readonly sources: readonly SourceRunSummary[];
  readonly timeZone?: string;
}

export const LOCATION_LABELS: Readonly<Record<LocationMode, string>> = {
  remote: 'Remoto',
  bh: 'Belo Horizonte/MG',
  both: 'Remoto ou Belo Horizonte/MG',
};

export const SOURCE_LABELS: Readonly<Record<SourceId, string>> = {
  arbeitnow: 'Arbeitnow',
  remotive: 'Remotive',
  github: 'GitHub',
  weworkremotely: 'We Work Remotely',
  programathor: 'ProgramaThor',
};

export function formatDateTime(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(',', '');
}

/** Carimbo seguro para nomes de arquivo: 2026-12-14_0930. */
export function fileTimestamp(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}_${hour}${get('minute')}${get('second')}`;
}

/** Mais recentes primeiro; empate resolvido pelo título. */
export function sortJobs(jobs: readonly Job[]): Job[] {
  return [...jobs].sort(
    (a, b) => b.postedAt.getTime() - a.postedAt.getTime() || a.title.localeCompare(b.title, 'pt-BR'),
  );
}
