/** Shared base for typed errors thrown by `@penmoss/model`. */
export class ModelError<Code extends string = string> extends Error {
  constructor(
    readonly code: Code,
    message: string,
    name = 'ModelError',
  ) {
    super(message);
    this.name = name;
  }
}
