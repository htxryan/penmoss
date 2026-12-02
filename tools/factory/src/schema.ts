/**
 * A small typed schema for the factory's config (T24 of PEN-219): one description gives both the
 * check, which names each problem by its path, and the type, by `Infer`. No schema library: the
 * factory's config is the only thing it reads this way.
 */

export interface Schema<T> {
  /** Records each problem with `value` at `path`; true when it has none. */
  readonly check: (value: unknown, path: string, problems: string[]) => boolean;
  /** Present only in the type: what a value that passes is. */
  readonly type?: T;
  /** The same schema, with `test` checked once the value passes; else `${path} ${message}`. */
  readonly refine: (test: (value: T) => boolean, message: string) => Schema<T>;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

interface Optional<T> extends Schema<T | undefined> {
  readonly optional: true;
}

type Shape = Readonly<Record<string, Schema<unknown>>>;
type OptionalKeys<S extends Shape> = {
  [K in keyof S]: S[K] extends Optional<unknown> ? K : never;
}[keyof S];

export type ObjectOf<S extends Shape> = {
  readonly [K in keyof S as K extends OptionalKeys<S> ? never : K]: Infer<S[K]>;
} & {
  readonly [K in keyof S as K extends OptionalKeys<S> ? K : never]?: Exclude<
    Infer<S[K]>,
    undefined
  >;
};

function schema<T>(check: Schema<T>['check']): Schema<T> {
  return {
    check,
    refine: (test, message) =>
      schema<T>((value, path, problems) => {
        if (!check(value, path, problems)) return false;
        if (test(value as T)) return true;
        problems.push(`${path} ${message}`);
        return false;
      }),
  };
}

/** A value `test` accepts, else `${path} ${message}`. */
export function custom<T>(test: (value: unknown) => boolean, message: string): Schema<T> {
  return schema<T>((value, path, problems) => {
    if (test(value)) return true;
    problems.push(`${path} ${message}`);
    return false;
  });
}

export const str = (): Schema<string> =>
  custom((v) => typeof v === 'string' && v !== '', 'must be a non-empty string');

export const int = (min = 0): Schema<number> =>
  custom(
    (v) => typeof v === 'number' && Number.isInteger(v) && v >= min,
    `must be an integer of at least ${min}`,
  );

export const bool = (): Schema<boolean> =>
  custom((v) => typeof v === 'boolean', 'must be true or false');

/** One of `values`, else `${path} ${message}`. */
export function oneOf<const V extends readonly string[]>(
  values: V,
  message: string,
): Schema<V[number]> {
  return custom((v) => (values as readonly unknown[]).includes(v), message);
}

/** A key that may be left out; when it's there, it must pass `inner`. */
export function optional<T>(inner: Schema<T>): Optional<T> {
  return {
    ...schema<T | undefined>((value, path, problems) =>
      value === undefined ? true : inner.check(value, path, problems),
    ),
    optional: true,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function asObject(value: unknown, path: string, problems: string[]): Record<string, unknown> {
  if (isObject(value)) return value;
  problems.push(`${path} must be an object`);
  return {};
}

/** An object with these keys, each checked in order (a missing object's keys are too). */
export function object<S extends Shape>(shape: S): Schema<ObjectOf<S>> {
  return schema((value, path, problems) => {
    const before = problems.length;
    const o = asObject(value, path, problems);
    for (const [key, inner] of Object.entries(shape))
      inner.check(o[key], `${path}.${key}`, problems);
    return problems.length === before;
  });
}

/** An object whose every key holds an `inner`. */
export function record<T>(inner: Schema<T>): Schema<Readonly<Record<string, T>>> {
  return schema((value, path, problems) => {
    const before = problems.length;
    for (const [key, v] of Object.entries(asObject(value, path, problems)))
      inner.check(v, `${path}.${key}`, problems);
    return problems.length === before;
  });
}

/** A non-empty list of `inner`. */
export function list<T>(inner: Schema<T>): Schema<readonly T[]> {
  return schema((value, path, problems) => {
    if (!Array.isArray(value) || value.length === 0) {
      problems.push(`${path} must be a non-empty list`);
      return false;
    }
    const before = problems.length;
    value.forEach((v, i) => inner.check(v, `${path}[${i}]`, problems));
    return problems.length === before;
  });
}
