/** Identificadores das fontes de vagas suportadas. */
export const SOURCE_IDS = ['arbeitnow', 'remotive', 'github', 'weworkremotely', 'programathor'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export function isSourceId(value: string): value is SourceId {
  return (SOURCE_IDS as readonly string[]).includes(value);
}

/** Vaga normalizada, independente da fonte de origem. */
export interface Job {
  /** Identificador estável: `${source}:${externalId}`. */
  readonly id: string;
  readonly source: SourceId;
  readonly externalId: string;
  readonly title: string;
  readonly company: string;
  readonly location: string;
  readonly remote: boolean;
  readonly url: string;
  readonly postedAt: Date;
  /** `true` quando a fonte não informa a data e usamos o momento da coleta. */
  readonly dateEstimated: boolean;
  readonly tags: readonly string[];
  /** Descrição em texto puro, truncada. */
  readonly description: string;
}

/** Vaga persistida no histórico local. */
export interface StoredJob extends Job {
  readonly fingerprint: string;
  readonly firstSeenAt: Date;
}

export interface RequestOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** Abstração mínima de HTTP: facilita mocks nos testes. */
export interface HttpClient {
  getJson(url: string, options?: RequestOptions): Promise<unknown>;
  getText(url: string, options?: RequestOptions): Promise<string>;
}

export interface FetchContext {
  readonly http: HttpClient;
  /** Momento de referência da busca (injetável para testes). */
  readonly now: Date;
  /** Vagas anteriores a esta data podem ser descartadas pela fonte. */
  readonly since: Date;
  readonly signal?: AbortSignal;
  /** Avisos não fatais (ex.: um dos feeds de uma fonte falhou). */
  readonly warn?: (message: string) => void;
}

export interface JobSource {
  readonly id: SourceId;
  readonly name: string;
  readonly description: string;
  fetchJobs(context: FetchContext): Promise<Job[]>;
}

/** Onde a vaga deve estar: remota, em BH/MG, ou qualquer uma das duas. */
export type LocationMode = 'remote' | 'bh' | 'both';
