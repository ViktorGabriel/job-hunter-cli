import { isBeloHorizonte, isRemote } from '../filters.js';
import type { Job } from '../types.js';
import {
  DEFAULT_TIME_ZONE,
  LOCATION_LABELS,
  SOURCE_LABELS,
  formatDateTime,
  sortJobs,
  type ReportMeta,
} from './format.js';

/** Escapa conteúdo para uso seguro dentro de uma célula de tabela Markdown. */
export function escapeMarkdownCell(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function escapeLinkText(value: string): string {
  return escapeMarkdownCell(value).replace(/([[\]])/g, '\\$1');
}

function locationLabel(job: Job): string {
  const badges: string[] = [];
  if (isRemote(job)) badges.push('🌎 Remoto');
  if (isBeloHorizonte(job)) badges.push('📍 BH/MG');
  const location = job.location && !/^remote$/i.test(job.location) ? job.location : '';
  return [location, ...badges].filter(Boolean).join(' · ') || '—';
}

export function renderMarkdown(jobs: readonly Job[], meta: ReportMeta): string {
  const timeZone = meta.timeZone ?? DEFAULT_TIME_ZONE;
  const sorted = sortJobs(jobs);
  const lines: string[] = [];

  lines.push('# Vagas de estágio — Desenvolvimento, Engenharia de Software e Dados', '');
  lines.push(
    `> Gerado em **${formatDateTime(meta.generatedAt, timeZone)}** · ` +
      `Janela: **últimas ${meta.hours}h** · Local: **${LOCATION_LABELS[meta.location]}**`,
    '',
  );

  lines.push('## Resumo', '');
  lines.push('| Fonte | Coletadas | Novas no relatório | Status |', '| --- | ---: | ---: | --- |');
  for (const source of meta.sources) {
    const count = sorted.filter((job) => job.source === source.id).length;
    const status = source.error ? `⚠️ ${escapeMarkdownCell(source.error)}` : '✅ OK';
    lines.push(`| ${source.name} | ${source.fetched} | ${count} | ${status} |`);
  }
  lines.push('', `**Total: ${sorted.length} ${sorted.length === 1 ? 'vaga nova' : 'vagas novas'}.**`, '');

  lines.push('## Vagas', '');
  if (sorted.length === 0) {
    lines.push('_Nenhuma vaga nova encontrada com os filtros atuais._', '');
    return lines.join('\n');
  }

  lines.push('| # | Vaga | Empresa | Local | Publicada | Fonte |', '| ---: | --- | --- | --- | --- | --- |');
  sorted.forEach((job, index) => {
    const posted = job.dateEstimated
      ? `~${formatDateTime(job.postedAt, timeZone)}`
      : formatDateTime(job.postedAt, timeZone);
    lines.push(
      `| ${index + 1} | [${escapeLinkText(job.title)}](${job.url}) | ${escapeMarkdownCell(job.company)} | ` +
        `${escapeMarkdownCell(locationLabel(job))} | ${posted} | ${SOURCE_LABELS[job.source]} |`,
    );
  });

  if (sorted.some((job) => job.dateEstimated)) {
    lines.push('', '_~ Data estimada: a fonte não informa a publicação; usamos o momento em que a vaga foi vista pela primeira vez._');
  }
  lines.push('');
  return lines.join('\n');
}
