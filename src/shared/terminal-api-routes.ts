const TERMINAL_API_ROUTE = /^\/api\/(state|objectives|tasks|runtime(?:\/(?:pause|resume))?|terminal\/comms|terminal\/do|terminal\/chat(?:\/[A-Za-z0-9_-]+)?|terminal\/control|terminal\/artifacts(?:\/read)?|assistant\/ask|approvals(?:\/[A-Za-z0-9_-]+\/(?:approve|deny))?)(?:\?.*)?$/;

/** Keep the Electron IPC bridge restricted to routes used by the terminal. */
export function isTerminalApiRouteAllowed(requestPath: string): boolean {
  return TERMINAL_API_ROUTE.test(requestPath);
}
