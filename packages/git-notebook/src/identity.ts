/**
 * A notebook's own commit identity (#170 F6), GitHub no-reply formatting (PEN-399), and the
 * shared commit-identity / GH007 recovery policy (PEN-415).
 */
export {
  gitHubAccount,
  isNoReplyEmail,
  isPrivateEmailRefusal,
  isTokenText,
  isTokenUser,
  noReplyEmail,
  noReplyIdentity,
  validCommitEmail,
  validCommitName,
  type GitHubAccount,
} from './identity-core';
export {
  ACCOUNT_RETRY_MS,
  CommitIdentityPolicy,
  isGitHubRemote,
  resolveRemoteHost,
  type CommitAuthor,
  type CommitIdentityEntry,
  type CommitIdentityHost,
} from './identity-policy';
