import * as cheerio from 'cheerio';
import type { FetchContext, Job, JobSource, SourceId } from '../types.js';
import { parseDate } from '../utils/text.js';
import { buildJob, collectSettled } from './shared.js';

export interface RssItem {
  readonly title: string;
  readonly link: string;
  readonly guid: string;
  readonly pubDate: Date | null;
  readonly description: string;
  readonly categories: string[];
  /** Elementos extras do item (ex.: <region> do We Work Remotely). */
  readonly extra: Readonly<Record<string, string>>;
}

/** Faz o parse de um feed RSS 2.0 usando o modo XML do Cheerio. */
export function parseRssFeed(xml: string): RssItem[] {
  const $ = cheerio.load(xml, { xml: true });
  const known = new Set(['title', 'link', 'guid', 'pubDate', 'description', 'category']);

  return $('item')
    .toArray()
    .map((element) => {
      const item = $(element);
      const text = (selector: string): string => item.children(selector).first().text().trim();
      const extra: Record<string, string> = {};
      item.children().each((_, child) => {
        const name = 'tagName' in child ? child.tagName : '';
        if (name && !known.has(name)) extra[name] = $(child).text().trim();
      });
      const link = text('link');
      return {
        title: text('title'),
        link,
        guid: text('guid') || link,
        pubDate: parseDate(text('pubDate')),
        description: text('description'),
        categories: item
          .children('category')
          .toArray()
          .map((c) => $(c).text().trim())
          .filter(Boolean),
        extra,
      };
    });
}

export interface RssSourceConfig {
  readonly id: SourceId;
  readonly name: string;
  readonly description: string;
  readonly feeds: readonly string[];
  /** Converte um item do feed em vaga (ou `null` para ignorar). */
  readonly mapItem: (item: RssItem) => Job | null;
}

export function createRssSource(config: RssSourceConfig): JobSource {
  return {
    id: config.id,
    name: config.name,
    description: config.description,
    async fetchJobs(context: FetchContext): Promise<Job[]> {
      const fetchFeed = async (feed: string): Promise<Job[]> => {
        const xml = await context.http.getText(feed, context.signal ? { signal: context.signal } : {});
        return parseRssFeed(xml)
          .map(config.mapItem)
          .filter((job): job is Job => job !== null);
      };
      return collectSettled(
        config.feeds.map((feed) => () => fetchFeed(feed)),
        (index) => `${config.name} (${config.feeds[index]?.split('/').pop() ?? '?'})`,
        context.warn,
      );
    },
  };
}

export const WWR_FEEDS: readonly string[] = [
  'https://weworkremotely.com/categories/remote-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss',
];

/** We Work Remotely: títulos no formato "Empresa: Cargo". */
export function mapWeWorkRemotelyItem(item: RssItem): Job | null {
  if (!item.title || !item.link || !item.pubDate) return null;
  const separator = item.title.indexOf(': ');
  const company = separator > 0 ? item.title.slice(0, separator) : '';
  const title = separator > 0 ? item.title.slice(separator + 2) : item.title;
  const slug = item.guid.split('/').filter(Boolean).pop() ?? item.guid;

  return buildJob('weworkremotely', {
    externalId: slug,
    title,
    company,
    location: item.extra['region'] || 'Remote',
    remote: true,
    url: item.link,
    postedAt: item.pubDate,
    tags: [...item.categories, item.extra['type'] ?? ''],
    descriptionHtml: item.description,
  });
}

export function createWeWorkRemotelySource(feeds: readonly string[] = WWR_FEEDS): JobSource {
  return createRssSource({
    id: 'weworkremotely',
    name: 'We Work Remotely',
    description: 'Feeds RSS (weworkremotely.com) — vagas remotas de programação',
    feeds,
    mapItem: mapWeWorkRemotelyItem,
  });
}
