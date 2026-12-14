import type { Job, LocationMode } from './types.js';
import { normalizeText } from './utils/text.js';

// Todas as expressões operam sobre texto normalizado (minúsculo e sem acentos).

const INTERNSHIP_PATTERNS: readonly RegExp[] = [
  /\bestagi(o|os|ario|aria|arios|arias)\b/,
  /\bintern(s|ship|ships)?\b/,
  /\bpraktik(um|ant|antin)\b/,
  /\bwerkstudent(in)?\b/,
  /\bworking student\b/,
];

const AREA_PATTERNS: readonly RegExp[] = [
  /\bdesenvolv(edor|edora|edores|imento)\b/,
  /\b(developer|development|dev|devs)\b/,
  /\bsoftware\b/,
  /\bengenh(aria|eiro|eira) de (software|dados|computacao|sistemas)\b/,
  /\b(software|data|backend|frontend|platform|cloud|ml|machine learning|qa|test|devops|site reliability) engineer(ing)?\b/,
  /\bprogram(ador|adora|acao|mer|ming)\b/,
  /\b(back|front)[ -]?end\b/,
  /\bfull[ -]?stack\b/,
  /\b(mobile|android|ios|web)\b/,
  /\b(dados|data|analytics|bi|business intelligence|etl)\b/,
  /\b(data science|cientista de dados|machine learning|aprendizado de maquina|inteligencia artificial|ml|ai|ia)\b/,
  /\b(python|java|javascript|typescript|node(js)?|react|angular|vue|golang|kotlin|swift|php|ruby|sql)\b/,
  /(^|[^a-z0-9])(c#|\.net)([^a-z0-9]|$)/,
  /\b(devops|sre|cloud|qa|quality assurance|testes? de software)\b/,
  /\b(sistemas|ciencia da computacao|computer science|informatik|softwareentwicklung|entwickler(in)?)\b/,
];

/** Áreas fora do escopo que costumam gerar falsos positivos ("Data Entry", "Software Sales"...). */
const AREA_EXCLUDE_PATTERNS: readonly RegExp[] = [
  /\bdata entry\b/,
  /\b(sales|vendas|vendedor|comercial|marketing|financeiro|finance|contabil|accounting)\b/,
  // Obs.: "legal" fica de fora de propósito — em português é adjetivo comum ("Empresa Legal").
  /\b(recursos humanos|human resources|rh|juridico|direito|recruit(er|ing)|recrutamento)\b/,
  /\b(mecanica|mechanical|civil|eletrica|electrical|quimica|chemical|producao|ambiental)\b/,
];

const REMOTE_PATTERNS: readonly RegExp[] = [
  /\bremot[oa]s?\b/,
  /\bremote\b/,
  /\bhome[ -]?office\b/,
  /\banywhere\b/,
  /\bwork from home\b/,
  /\bwfh\b/,
  /\bteletrabalho\b/,
  /\b100% online\b/,
];

const BH_PATTERNS: readonly RegExp[] = [
  /\bbelo horizonte\b/,
  /\bbh\b/,
  /\bminas gerais\b/,
  /\bmg\b/,
  /\b(contagem|betim|nova lima)\b/,
];

const matchesAny = (text: string, patterns: readonly RegExp[]): boolean =>
  patterns.some((pattern) => pattern.test(text));

const titleAndTags = (job: Job): string => normalizeText([job.title, ...job.tags].join(' '));

export function isInternship(job: Job): boolean {
  return matchesAny(titleAndTags(job), INTERNSHIP_PATTERNS);
}

export function matchesArea(job: Job, extraKeywords: readonly string[] = []): boolean {
  const title = normalizeText(job.title);
  if (matchesAny(title, AREA_EXCLUDE_PATTERNS) && !/\b(software|developer|desenvolv)/.test(title)) {
    return false;
  }
  const text = titleAndTags(job);
  if (matchesAny(text, AREA_PATTERNS)) return true;
  return extraKeywords.some((keyword) => {
    const needle = normalizeText(keyword);
    return needle.length > 0 && text.includes(needle);
  });
}

export function isRemote(job: Job): boolean {
  if (job.remote) return true;
  return matchesAny(normalizeText(`${job.location} ${job.title} ${job.tags.join(' ')}`), REMOTE_PATTERNS);
}

export function isBeloHorizonte(job: Job): boolean {
  return matchesAny(normalizeText(`${job.location} ${job.title} ${job.tags.join(' ')}`), BH_PATTERNS);
}

export function matchesLocation(job: Job, mode: LocationMode): boolean {
  switch (mode) {
    case 'remote':
      return isRemote(job);
    case 'bh':
      return isBeloHorizonte(job);
    case 'both':
      return isRemote(job) || isBeloHorizonte(job);
  }
}

/** Tolerância para relógios ligeiramente adiantados nas fontes. */
const FUTURE_SKEW_MS = 60 * 60 * 1000;

export function isRecent(job: Job, since: Date, now: Date): boolean {
  const time = job.postedAt.getTime();
  if (Number.isNaN(time)) return false;
  return time >= since.getTime() && time <= now.getTime() + FUTURE_SKEW_MS;
}

export interface FilterOptions {
  readonly since: Date;
  readonly now: Date;
  readonly location: LocationMode;
  readonly extraKeywords?: readonly string[];
}

export interface FilterStats {
  total: number;
  notRecent: number;
  notInternship: number;
  outOfArea: number;
  outOfLocation: number;
  kept: number;
}

export interface FilterResult {
  readonly jobs: Job[];
  readonly stats: FilterStats;
}

/** Aplica, em ordem, os filtros de data, estágio, área e localização. */
export function filterJobs(jobs: readonly Job[], options: FilterOptions): FilterResult {
  const stats: FilterStats = {
    total: jobs.length,
    notRecent: 0,
    notInternship: 0,
    outOfArea: 0,
    outOfLocation: 0,
    kept: 0,
  };
  const kept: Job[] = [];

  for (const job of jobs) {
    if (!isRecent(job, options.since, options.now)) {
      stats.notRecent++;
    } else if (!isInternship(job)) {
      stats.notInternship++;
    } else if (!matchesArea(job, options.extraKeywords)) {
      stats.outOfArea++;
    } else if (!matchesLocation(job, options.location)) {
      stats.outOfLocation++;
    } else {
      kept.push(job);
    }
  }

  stats.kept = kept.length;
  return { jobs: kept, stats };
}

/** Remove duplicatas dentro de uma mesma execução (mesmo id ou mesma URL). */
export function dedupeJobs(jobs: readonly Job[]): Job[] {
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const result: Job[] = [];
  for (const job of jobs) {
    if (seenIds.has(job.id) || seenUrls.has(job.url)) continue;
    seenIds.add(job.id);
    seenUrls.add(job.url);
    result.push(job);
  }
  return result;
}
