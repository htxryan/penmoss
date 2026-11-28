// The types of fetch-app.mjs, for its test (test/fetch-app.test.ts).
export function appId(dir: string): string;
export function wantedId(indexJs: string): string | null;
export function unpack(tarGz: Uint8Array, dir: string): void;
