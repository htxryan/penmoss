/**
 * Plugin frames under `vite dev` and `vite preview` (PEN-296 T3): the runner at `FRAME_PATH`,
 * as the relay serves its own, and `GRANT_PATH`, which signs a grant for the web suite's
 * stand-in Mac (`frames.sign` in test/e2e/support). The key is made when the server starts, so
 * only this server's grants verify. Neither route is in a built app: the Mac and the relay serve
 * their own runner.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { runnerImport, type Plugin } from 'vite';

const FRAME_PATH = '/__penmoss/frame';
const GRANT_PATH = '/__penmoss/frame-grant';

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

type Grant = typeof import('@penmoss/plugin-runner/grant');
type Serve = typeof import('@penmoss/plugin-runner/serve');

/** The runner's TypeScript, through Vite's own loader: the config's loader can't import it. */
async function runner(): Promise<{ grant: Grant; serve: Serve; key: CryptoKey }> {
  const grant = (await runnerImport<Grant>('@penmoss/plugin-runner/grant')).module;
  const serve = (await runnerImport<Serve>('@penmoss/plugin-runner/serve')).module;
  return { grant, serve, key: await grant.frameKey(randomBytes(32)) };
}

export function frameDevServer(): Plugin {
  let loaded: ReturnType<typeof runner> | null = null;
  const handle = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== FRAME_PATH && url.pathname !== GRANT_PATH) {
      next();
      return;
    }
    const { grant, serve, key } = await (loaded ??= runner());
    if (url.pathname === FRAME_PATH) {
      await send(res, await serve.serveRunner(new Request(url), key));
      return;
    }
    if (url.pathname === GRANT_PATH && req.method === 'POST') {
      const signed = await grant.signRequest(key, await body(req));
      if (!signed) {
        res.statusCode = 400;
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({ url: `${url.origin}${FRAME_PATH}?${signed.query}`, token: signed.token }),
      );
      return;
    }
    next();
  };
  return {
    name: 'penmoss-frames',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next).catch(() => {
          if (!res.writableEnded) res.end();
        });
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next).catch(() => {
          if (!res.writableEnded) res.end();
        });
      });
    },
  };
}
