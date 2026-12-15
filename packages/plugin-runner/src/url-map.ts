/**
 * A frame's files as blob: URLs (PEN-296 T3, P3), made when first referenced: a stylesheet or a
 * module is rewritten first, so its own references reach their files too. A module that imports
 * one that imports it back can't be made this way; that import stays as written, and fails.
 */
import { resolveRef, typeOf } from './paths';
import { rewriteCss, rewriteModule, type RefUse } from './rewrite';

export interface UrlMapOptions {
  readonly makeUrl?: (blob: Blob) => string;
  /** Optional source transform (e.g. Sucrase JSX/TSX → ESM) run before module import rewriting. */
  readonly transformModule?: (path: string, source: string) => string;
  /** Bare module specifiers mapped to offline runtime URLs (`react`, `lucide-react`, `recharts`, …). */
  readonly bareImports?: ReadonlyMap<string, string>;
}

const MODULE_EXTS = ['.tsx', '.ts', '.jsx', '.js', '.mjs'];

export class UrlMap {
  private readonly made = new Map<string, string>();
  private readonly making = new Set<string>();
  private readonly decoder = new TextDecoder();
  private readonly makeUrl: (blob: Blob) => string;
  private readonly transformModule?: ((path: string, source: string) => string) | undefined;
  private readonly bareImports?: ReadonlyMap<string, string> | undefined;

  constructor(
    private readonly files: ReadonlyMap<string, Uint8Array>,
    makeUrlOrOptions: ((blob: Blob) => string) | UrlMapOptions = (blob) =>
      URL.createObjectURL(blob),
  ) {
    if (typeof makeUrlOrOptions === 'function') {
      this.makeUrl = makeUrlOrOptions;
    } else {
      this.makeUrl = makeUrlOrOptions.makeUrl ?? ((blob) => URL.createObjectURL(blob));
      this.transformModule = makeUrlOrOptions.transformModule;
      this.bareImports = makeUrlOrOptions.bareImports;
    }
  }

  /** The file's bytes, or undefined when the frame has no such file. */
  file(path: string): Uint8Array | undefined {
    return this.files.get(path);
  }

  private findPath(path: string, use: RefUse): string | null {
    if (this.files.has(path)) return path;
    if (use === 'module') {
      for (const ext of MODULE_EXTS) {
        if (this.files.has(path + ext)) return path + ext;
      }
      for (const ext of MODULE_EXTS) {
        if (this.files.has(`${path}/index${ext}`)) return `${path}/index${ext}`;
      }
    }
    return null;
  }

  /** The URL `ref`, written in the file at `from`, becomes; null to leave it as written. */
  resolve(from: string, ref: string, use: RefUse): string | null {
    if (use === 'module' && this.bareImports) {
      const mapped = this.bareImports.get(ref.trim());
      if (mapped) return mapped;
    }
    const found = resolveRef(from, ref);
    if (!found) return null;
    const actual = this.findPath(found.path, use);
    if (!actual) return null;
    const url = this.url(actual, use);
    if (!url) return null;
    // A blob: URL takes no query; a fragment (an SVG sprite's #id) stays.
    const hash = found.suffix.indexOf('#');
    return hash < 0 ? url : url + found.suffix.slice(hash);
  }

  /** The blob: URL of one file, prepared for its use. */
  url(path: string, use: RefUse): string | null {
    // A page in a frame of its own isn't a file to load: the runner opens links itself.
    if (use === 'page') return null;
    const as = use === 'module' || use === 'style' ? use : 'raw';
    const key = `${as}:${path}`;
    const known = this.made.get(key);
    if (known) return known;
    const bytes = this.files.get(path);
    if (!bytes) return null;
    if (this.making.has(key)) return null;
    this.making.add(key);
    try {
      let body: BlobPart = bytes as BlobPart;
      let type = typeOf(path);
      if (as === 'module') {
        let source = this.decoder.decode(bytes);
        if (this.transformModule) source = this.transformModule(path, source);
        body = rewriteModule(source, (ref, refUse) => this.resolve(path, ref, refUse));
        type = 'text/javascript';
      } else if (as === 'style') {
        body = rewriteCss(this.decoder.decode(bytes), (ref, refUse) =>
          this.resolve(path, ref, refUse),
        );
        type = 'text/css';
      }
      const url = this.makeUrl(new Blob([body], { type }));
      this.made.set(key, url);
      return url;
    } finally {
      this.making.delete(key);
    }
  }
}
