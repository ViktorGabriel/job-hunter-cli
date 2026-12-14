import * as cheerio from 'cheerio';
import type { FetchContext, Job, JobSource } from '../types.js';
import { buildJob } from './shared.js';

export const PROGRAMATHOR_BASE_URL = 'https://programathor.com.br';
export const PROGRAMATHOR_LIST_URL = `${PROGRAMATHOR_BASE_URL}/jobs`;

interface CardInfo {
  company: string;
  location: string;
  tags: string[];
}

/** Classifica os itens com ícone do card (empresa, local, nível...). */
function classifyCardItems(items: readonly { text: string; icon: string }[]): CardInfo {
  const info: CardInfo = { company: '', location: '', tags: [] };
  for (const { text, icon } of items) {
    if (!text) continue;
    if (/briefcase|building/.test(icon) && !info.company) info.company = text;
    else if (/map-marker/.test(icon) && !info.location) info.location = text;
    else info.tags.push(text);
  }
  return info;
}

/**
 * Faz o scraping leve da listagem do ProgramaThor (vagas de tecnologia no Brasil).
 * A página não informa data de publicação: usamos o momento da coleta
 * (`dateEstimated`) e o histórico em SQLite evita repetir vagas já vistas.
 */
export function parseProgramathorHtml(html: string, now: Date): Job[] {
  const $ = cheerio.load(html);
  const jobs: Job[] = [];
  const seen = new Set<string>();

  $('a[href^="/jobs/"]').each((_, anchor) => {
    const link = $(anchor);
    const href = link.attr('href') ?? '';
    const idMatch = /^\/jobs\/(\d+)/.exec(href);
    const heading = link.find('h3').first();
    if (!idMatch?.[1] || heading.length === 0 || seen.has(idMatch[1])) return;
    seen.add(idMatch[1]);

    const titleNode = heading.clone();
    titleNode.find('span').remove(); // remove selos como "NOVA"
    const title = titleNode.text().replace(/\s+/g, ' ').trim();
    if (!title) return;

    const container = link.closest('.cell-list');
    const card = container.length > 0 ? container : link;
    const info = classifyCardItems(
      card
        .find('.cell-list-content-icon span')
        .toArray()
        .map((span) => ({
          text: $(span).text().replace(/\s+/g, ' ').trim(),
          icon: $(span).find('i').attr('class') ?? '',
        })),
    );
    const tags = [...info.tags, ...card.find('.tag-list span, .tags span').toArray().map((t) => $(t).text().trim())];

    jobs.push(
      buildJob('programathor', {
        externalId: idMatch[1],
        title,
        company: info.company,
        location: info.location,
        remote: /remot/i.test(info.location),
        url: new URL(href, PROGRAMATHOR_BASE_URL).toString(),
        postedAt: now,
        dateEstimated: true,
        tags,
      }),
    );
  });

  return jobs;
}

export interface ProgramathorOptions {
  readonly urls?: readonly string[];
}

export function createProgramathorSource(options: ProgramathorOptions = {}): JobSource {
  const urls = options.urls ?? [PROGRAMATHOR_LIST_URL];

  return {
    id: 'programathor',
    name: 'ProgramaThor',
    description: 'Scraping leve (programathor.com.br) — vagas de TI no Brasil',
    async fetchJobs(context: FetchContext): Promise<Job[]> {
      const jobs: Job[] = [];
      for (const url of urls) {
        const html = await context.http.getText(url, context.signal ? { signal: context.signal } : {});
        const parsed = parseProgramathorHtml(html, context.now);
        if (parsed.length === 0) {
          context.warn?.(`ProgramaThor: nenhuma vaga encontrada em ${url} (o layout pode ter mudado)`);
        }
        jobs.push(...parsed);
      }
      return jobs;
    },
  };
}
