import raw from '../fixtures/canary-notebook/canaries.json' with { type: 'json' };

export interface Canaries {
  readonly version: number;
  readonly pattern: string;
  readonly notebook: string;
  readonly repository: string;
  readonly repositoryUrl: string;
  readonly branch: string;
  readonly login: string;
  readonly email: string;
  readonly token: string;
  readonly search: string;
  readonly notes: readonly { readonly path: string; readonly title: string }[];
  readonly folders: readonly string[];
  readonly tags: readonly string[];
  readonly attachments: readonly string[];
  readonly links: readonly string[];
  readonly body: readonly string[];
  readonly strings: readonly string[];
}

export const CANARIES: Canaries = raw;
