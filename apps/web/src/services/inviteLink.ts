/**
 * The link to share for joining with `code`. The code is in the path, not after a `#`, because that
 * is all the phones can go by when deciding whether to open the link in the app.
 */
export const inviteUrl = (code: string): string =>
  `${globalThis.window?.location.origin ?? ""}/join/${code}`;

/** The address in this app for an invite link's path, or null for any other path. */
export const joinHash = (pathname: string): string | null => {
  const code = /^\/join\/([\w-]+)\/?$/.exec(pathname)?.[1];
  return code === undefined ? null : `/#/join/${code}`;
};

/** Moves an invite link's code to where the router looks for it. Call before the router starts. */
export const adoptInvitePath = (): void => {
  const address = joinHash(globalThis.window.location.pathname);
  if (address !== null) globalThis.window.history.replaceState(null, "", address);
};

/** Pulls an invite code from a full URL, a `/join/<code>` path, or a raw code. */
export const parseInviteCode = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const fromPath = /(?:^|#|\/)join\/([\w-]+)\/?(?:[?#].*)?$/.exec(trimmed)?.[1];
  if (fromPath !== undefined) return fromPath;
  return /^[\w-]+$/.test(trimmed) ? trimmed : null;
};
