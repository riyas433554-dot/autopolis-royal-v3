export function isOwnerLifecycleRequest(req, expectedToken) {
  if (typeof expectedToken !== 'string' || expectedToken.length === 0) return false;
  const authorization = req?.headers?.authorization;
  return typeof authorization === 'string' && authorization === 'Bearer ' + expectedToken;
}
