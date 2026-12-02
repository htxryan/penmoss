/**
 * The relay's answers, one shape per surface (T20 of PEN-219, A1747):
 *
 * - **The app's calls** (`/app/…`, Add Notebook's `/notebooks/add/call`, the bridge's, git and
 *   writer calls): `{ ok: true, value }` or `{ ok: false, error: { code, message } }`, never
 *   stored. The git calls send the same in the wire's encoding.
 * - **MCP** (`/mcp`): JSON-RPC. A refusal before any message is read is a JSON-RPC error with
 *   id null, as a parse error is.
 *
 * Pages (HTML) and redirects are neither.
 */
import { rpcError } from '@penmoss/git-notebook/local';

/** What a refused app call answers. */
export interface Refusal {
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string };
}

/** A refused app call's body. */
export const refusal = (code: string, message: string): Refusal => ({
  ok: false,
  error: { code, message },
});

/** An app call's answer, never stored. */
export const appJson = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

/** A refused app call. */
export const appRefusal = (
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
) => appJson(status, refusal(code, message), headers);

/** An answer on the MCP endpoint. */
export const mcpJson = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/** JSON-RPC's code for a server's own refusal. */
const SERVER_ERROR = -32000;

/** The MCP endpoint refusing before it reads a message. */
export const mcpRefusal = (status: number, message: string, headers: Record<string, string> = {}) =>
  mcpJson(status, rpcError(null, SERVER_ERROR, message), headers);
