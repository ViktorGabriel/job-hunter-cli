import { DESCRIPTION_MAX_LENGTH, UNKNOWN_COMPANY } from '../config.js';
import type { Job, SourceId } from '../types.js';
import { htmlToText, truncate } from '../utils/text.js';

export interface JobInput {
  readonly externalId: string;
  readonly title: string;
  readonly company: string;
  readonly location: string;
  readonly remote: boolean;
  readonly url: string;
  readonly postedAt: Date;
  readonly dateEstimated?: boolean;
  readonly tags?: readonly string[];
  readonly descriptionHtml?: string;
}

/** Cria um Job padronizado (trim, descrição em texto puro e truncada). */
export function buildJob(source: SourceId, input: JobInput): Job {
  const tags = [...new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))];
  return {
    id: `${source}:${input.externalId}`,
    source,
    externalId: input.externalId,
    title: input.title.trim(),
    company: input.company.trim() || UNKNOWN_COMPANY,
    location: input.location.trim(),
    remote: input.remote,
    url: input.url.trim(),
    postedAt: input.postedAt,
    dateEstimated: input.dateEstimated ?? false,
    tags,
    description: truncate(htmlToText(input.descriptionHtml ?? ''), DESCRIPTION_MAX_LENGTH),
  };
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Executa várias requisições de uma fonte de forma tolerante: falhas parciais
 * viram avisos; só lança erro se todas falharem.
 */
export async function collectSettled<T>(
  tasks: readonly (() => Promise<T[]>)[],
  labelFor: (index: number) => string,
  warn?: (message: string) => void,
): Promise<T[]> {
  const results = await Promise.allSettled(tasks.map((task) => task()));
  const items: T[] = [];
  const errors: string[] = [];

  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      items.push(...result.value);
    } else {
      errors.push(`${labelFor(index)}: ${describeError(result.reason)}`);
    }
  });

  // Falha total: um único erro agregado (sem avisos duplicados).
  if (errors.length > 0 && errors.length === results.length) {
    // As mensagens de HttpError/rede já indicam a URL; basta juntá-las sem repetição.
    const unique = [...new Set(results.map((r) => (r.status === 'rejected' ? describeError(r.reason) : '')))];
    throw new Error(unique.join('; '));
  }
  // Falha parcial: avisa e segue com o que foi coletado.
  errors.forEach((message) => warn?.(message));
  return items;
}
