/** Progress used to decide whether this lyrics drawer session has visited comments. */
export type LazyCommentsVisit = {
  identity: string;
  enabled: boolean;
  sawLyrics: boolean;
  visited: boolean;
};

/**
 * Remember a comments visit for one open drawer + track identity. A newly
 * selected track must first be observed on its lyrics page: usePageSnap may
 * still report the previous track's comments page for the first render after
 * a track change.
 */
export function advanceLazyCommentsVisit(
  previous: LazyCommentsVisit | null,
  identity: string,
  page: 0 | 1,
  enabled: boolean,
): LazyCommentsVisit {
  if (!enabled) {
    if (previous?.identity === identity && !previous.enabled && !previous.sawLyrics && !previous.visited) return previous;
    return { identity, enabled: false, sawLyrics: false, visited: false };
  }

  if (!previous || previous.identity !== identity || !previous.enabled) {
    return { identity, enabled: true, sawLyrics: page === 0, visited: false };
  }

  const sawLyrics = previous.sawLyrics || page === 0;
  const visited = previous.visited || (page === 1 && sawLyrics);
  return sawLyrics === previous.sawLyrics && visited === previous.visited
    ? previous
    : { identity, enabled: true, sawLyrics, visited };
}

export function shouldMountLazyComments(state: LazyCommentsVisit, identity: string, enabled: boolean) {
  return enabled && state.enabled && state.identity === identity && state.visited;
}
