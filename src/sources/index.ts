import type { JobSource, SourceId } from '../types.js';
import { SOURCE_IDS } from '../types.js';
import { createArbeitnowSource } from './arbeitnow.js';
import { createGithubSource } from './github.js';
import { createProgramathorSource } from './programathor.js';
import { createRemotiveSource } from './remotive.js';
import { createWeWorkRemotelySource } from './rss.js';

export interface SourceFactoryOptions {
  readonly githubRepos?: readonly string[];
  readonly githubToken?: string | undefined;
}

/** Instancia todas as fontes disponíveis, na ordem de SOURCE_IDS. */
export function createAllSources(options: SourceFactoryOptions = {}): JobSource[] {
  const byId: Record<SourceId, JobSource> = {
    arbeitnow: createArbeitnowSource(),
    remotive: createRemotiveSource(),
    github: createGithubSource({
      ...(options.githubRepos ? { repos: options.githubRepos } : {}),
      token: options.githubToken,
    }),
    weworkremotely: createWeWorkRemotelySource(),
    programathor: createProgramathorSource(),
  };
  return SOURCE_IDS.map((id) => byId[id]);
}

export function selectSources(all: readonly JobSource[], ids: readonly SourceId[]): JobSource[] {
  if (ids.length === 0) return [...all];
  return all.filter((source) => ids.includes(source.id));
}

export { createArbeitnowSource } from './arbeitnow.js';
export { createGithubSource } from './github.js';
export { createProgramathorSource } from './programathor.js';
export { createRemotiveSource } from './remotive.js';
export { createRssSource, createWeWorkRemotelySource, parseRssFeed } from './rss.js';
