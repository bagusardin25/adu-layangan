// Whether Reddit lets the game act from the player's own account yet.

/**
 * Reddit posts a comment or joins a subreddit from the player's own account only once it has
 * approved the app. Until then both run from the app's account for everyone except the app's
 * owner, so the copy promises less. Set this to true when Reddit approves the app.
 */
export const ACTS_AS_PLAYER = false;

/** Reddit usernames match whatever their capitals. */
export const sameAccount = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();
