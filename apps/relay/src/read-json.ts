/**
 * A response's JSON as `T`. Workers' `Response.json<T>()` is theirs alone; the relay's modules the
 * app in a browser's tests run too (PEN-201) read JSON through this, under either's types.
 */
export const readJson = async <T>(response: Response): Promise<T> => {
  const value: unknown = await response.json();
  return value as T;
};
