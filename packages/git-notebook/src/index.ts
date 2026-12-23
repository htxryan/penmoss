/**
 * `@penmoss/git-notebook` (T50 G1, #149): a notebook that syncs only through a git repository.
 * The layout and writer logs (A821), the sync engine over a `GitTransport` (A822), deterministic
 * rendering with stored names (A823) and Delete for good (A828). Platform-free: system git for
 * Node is in `@penmoss/git-notebook/node`, the local notes API in `@penmoss/git-notebook/local`.
 */
export * from './actors';
export * from './agent-activity';
export { ArchiveTransport, type Listings } from './archive-transport';
export * from './cadence';
export * from './engine';
export { goingOn } from './going-on';
export * from './history';
export * from './layout';
export * from './local-error';
export * from './memory';
export * from './names';
export * from './purge';
export * from './render';
export * from './summaries';
export * from './replica';
export * from './sessions';
export * from './transport';
export * from './identity';
export * from './writer';
export { isUpdate } from './yjs';
export * from './ops';
export * from './op-transport';
export * from './wire';
export * from './place';
export * from './plugins';
