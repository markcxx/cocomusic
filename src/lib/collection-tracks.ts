'use client';

import { catalogApi, type CatalogSource } from './catalog-client';
import { localPlaylists } from './local-playlists';
import { PLAYLIST_TRACK_LIMIT, type LocalPlaylistSummary } from './me-client';
import { toTrack } from './to-track';
import type { Track } from '@/types/music';

/** A platform playlist or album, on its own platform (undefined = the selected one). */
export type CollectionRef = { kind: 'playlist' | 'album'; id: string; source?: CatalogSource; reverse?: boolean };

// Keep the UI's page size: page-number providers cannot switch sizes mid-walk.
const BATCH = 50;
// Bound malformed upstream pagination even when every cursor keeps advancing.
const MAX_PAGES = 2000;

/**
 * Every song of a collection, continuing from the upstream `nextOffset`,
 * up to `cap` unique tracks. Albums arrive whole. A page that fails after some songs were
 * gathered ends the walk with what is there; failing before that throws.
 */
export async function fetchCollectionTracks(ref: CollectionRef, have: Track[] = [], cap = PLAYLIST_TRACK_LIMIT, nextOffset = have.length): Promise<Track[]> {
  const all: Track[] = [];
  const ids = new Set<string>();
  const append = (tracks: Track[]) => {
    for (const track of tracks) {
      if (all.length >= cap) break;
      if (ids.has(track.id)) continue;
      ids.add(track.id);
      all.push(track);
    }
  };
  append(have);
  if (ref.kind === 'album') {
    if (!have.length && all.length < cap) append((await catalogApi.album(ref.id, undefined, ref.source)).tracks.map(toTrack));
    return all;
  }
  let offset = nextOffset;
  const signatures = new Set<string>();
  for (let count = 0; all.length < cap && count < MAX_PAGES; count++) {
    let page;
    try {
      page = await catalogApi.playlist(ref.id, offset, BATCH, undefined, ref.source, ref.reverse);
    } catch (error) {
      if (!all.length) throw error;
      break;
    }
    const tracks = page.tracks.map(toTrack);
    // Repeating a nonempty page with a new cursor indicates a broken upstream
    // walk. Empty pages may represent different ranges of unavailable songs.
    const signature = tracks.length ? JSON.stringify(tracks.map(track => track.id)) : '';
    if (signature && signatures.has(signature)) break;
    if (signature) signatures.add(signature);
    append(tracks);
    const followingOffset = page.nextOffset ?? offset + page.tracks.length;
    if (!page.hasMore || !Number.isSafeInteger(followingOffset) || followingOffset <= offset) break;
    offset = followingOffset;
  }
  return all;
}

/** Copy a platform playlist or album into a new 本地歌单 (name, description and cover come along). */
export async function saveCollectionLocally(ref: CollectionRef, info: { name: string; description?: string; cover?: string; source: CatalogSource }, have: Track[] = []): Promise<LocalPlaylistSummary> {
  const tracks = await fetchCollectionTracks(ref, have);
  return localPlaylists.create({
    name: info.name,
    description: info.description,
    cover: info.cover,
    origin: { kind: ref.kind, source: info.source, id: ref.id },
    tracks,
  });
}
