import type { LocationMode } from './types.js';

export const DEFAULT_HOURS = 48;
export const DEFAULT_OUTPUT_DIR = 'output';
export const DEFAULT_DB_PATH = 'data/jobs.db';
export const DEFAULT_LOCATION_MODE: LocationMode = 'both';
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DESCRIPTION_MAX_LENGTH = 500;
export const UNKNOWN_COMPANY = 'Não informado';
export const USER_AGENT = 'job-hunter-cli/1.0 (+https://github.com/ViktorGabriel/job-hunter-cli)';

/** Repositórios da comunidade brasileira que publicam vagas como issues. */
export const DEFAULT_GITHUB_REPOS: readonly string[] = [
  'frontendbr/vagas',
  'backend-br/vagas',
  'react-brasil/vagas',
];
