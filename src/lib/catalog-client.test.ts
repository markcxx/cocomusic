import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { catalogApi, CatalogRequestError, currentSource, setCatalogSource, type Lyrics } from './catalog-client';

const lyrics = (text: string): Lyrics => ({ synced: true, lines: [{ time: 0, text }] });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mockFetch(t: TestContext, load: (url: URL, signal?: AbortSignal | null) => Promise<Response>) {
  return t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => load(new URL(String(input), 'http://localhost'), init?.signal));
}

test('simultaneous lyrics consumers share one request and the settled result', async t => {
  const response = deferred<Response>();
  const fetch = mockFetch(t, async () => response.promise);
  const first = catalogApi.lyrics('shared-lyrics', new AbortController().signal, 'qq');
  const second = catalogApi.lyrics('shared-lyrics', new AbortController().signal, 'qq');
  assert.equal(fetch.mock.callCount(), 1);
  response.resolve(Response.json(lyrics('shared')));
  assert.deepEqual(await first, lyrics('shared'));
  assert.deepEqual(await second, lyrics('shared'));
  assert.deepEqual(await catalogApi.lyrics('shared-lyrics', undefined, 'qq'), lyrics('shared'));
  assert.equal(fetch.mock.callCount(), 1, 'opening another song surface reuses fresh lyrics');
});

test('metadata identity separates song, platform and section and resolves the default platform per call', async t => {
  const previous = currentSource();
  t.after(() => setCatalogSource(previous));
  const fetch = mockFetch(t, async url => url.searchParams.get('section') === 'lyrics'
    ? Response.json(lyrics(`${url.searchParams.get('source')}:${url.searchParams.get('id')}`))
    : Response.json({ likeCount: 123, commentCount: 456 }));
  setCatalogSource('qq');
  assert.deepEqual(await catalogApi.lyrics('metadata-identity'), lyrics('qq:metadata-identity'));
  setCatalogSource('netease');
  assert.deepEqual(await catalogApi.lyrics('metadata-identity'), lyrics('netease:metadata-identity'));
  assert.deepEqual(await catalogApi.lyrics('metadata-identity', undefined, 'qq'), lyrics('qq:metadata-identity'));
  assert.deepEqual(await catalogApi.songStats('metadata-identity', undefined, 'qq'), { likeCount: 123, commentCount: 456 });
  assert.deepEqual(await catalogApi.lyrics('different-song', undefined, 'qq'), lyrics('qq:different-song'));
  assert.equal(fetch.mock.callCount(), 4);
});

test('cancelling one metadata consumer leaves the shared request available to other consumers', async t => {
  const response = deferred<Response>();
  let upstream!: AbortSignal;
  const fetch = mockFetch(t, async (_url, signal) => { upstream = signal!; return response.promise; });
  const first = new AbortController();
  const second = new AbortController();
  const cancelled = catalogApi.songStats('individual-cancel', first.signal, 'qq');
  const remaining = catalogApi.songStats('individual-cancel', second.signal, 'qq');
  const reason = new Error('one surface unmounted');
  const rejected = assert.rejects(cancelled, error => error === reason);
  first.abort(reason);
  await rejected;
  assert.equal(upstream.aborted, false, 'another surface is still waiting for the same song');
  response.resolve(Response.json({ commentCount: 12 }));
  assert.deepEqual(await remaining, { commentCount: 12 });
  assert.deepEqual(await catalogApi.songStats('individual-cancel', undefined, 'qq'), { commentCount: 12 });
  assert.equal(fetch.mock.callCount(), 1);
  second.abort();
  assert.equal(upstream.aborted, false, 'settled consumers have removed their abort listeners');
});

test('the last cancellation releases the request and a late response cannot replace a newer result', async t => {
  const old = deferred<Response>();
  const signals: AbortSignal[] = [];
  const fetch = mockFetch(t, async (_url, signal) => {
    signals.push(signal!);
    return signals.length === 1 ? old.promise : Response.json(lyrics('new'));
  });
  const controller = new AbortController();
  const cancelled = catalogApi.lyrics('last-cancel', controller.signal, 'qq');
  const rejected = assert.rejects(cancelled, { name: 'AbortError' });
  controller.abort();
  await rejected;
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(await catalogApi.lyrics('last-cancel', undefined, 'qq'), lyrics('new'));
  old.resolve(Response.json(lyrics('late old')));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(await catalogApi.lyrics('last-cancel', undefined, 'qq'), lyrics('new'));
  assert.equal(fetch.mock.callCount(), 2);
});

test('a pre-aborted caller neither starts a request nor receives a cached result', async t => {
  const controller = new AbortController();
  controller.abort();
  const fetch = mockFetch(t, async () => Response.json(lyrics('cached')));
  await assert.rejects(catalogApi.lyrics('pre-aborted', controller.signal, 'qq'), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
  await catalogApi.lyrics('pre-aborted', undefined, 'qq');
  await assert.rejects(catalogApi.lyrics('pre-aborted', controller.signal, 'qq'), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('metadata TTL starts at resolution and expires stats before lyrics', async t => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const response = deferred<Response>();
  const fetch = mockFetch(t, async url => {
    if (url.searchParams.get('section') === 'stats') return Response.json({ commentCount: 3 });
    return response.promise;
  });
  const loading = catalogApi.lyrics('metadata-ttl', undefined, 'qq');
  now += 60_000;
  response.resolve(Response.json(lyrics('ttl')));
  await loading;
  await catalogApi.songStats('metadata-ttl', undefined, 'qq');
  now += 29_999;
  await catalogApi.lyrics('metadata-ttl', undefined, 'qq');
  await catalogApi.songStats('metadata-ttl', undefined, 'qq');
  assert.equal(fetch.mock.callCount(), 2);
  now += 1;
  await catalogApi.songStats('metadata-ttl', undefined, 'qq');
  assert.equal(fetch.mock.callCount(), 3);
  now += 269_999;
  await catalogApi.lyrics('metadata-ttl', undefined, 'qq');
  assert.equal(fetch.mock.callCount(), 3, 'lyrics remain cached for five minutes after the response');
  now += 1;
  fetch.mock.mockImplementation(async () => Response.json(lyrics('refreshed')));
  assert.deepEqual(await catalogApi.lyrics('metadata-ttl', undefined, 'qq'), lyrics('refreshed'));
  assert.equal(fetch.mock.callCount(), 4);
});

test('HTTP and network failures are shared only while pending and do not poison a retry', async t => {
  const first = deferred<Response>();
  const fetch = mockFetch(t, async () => first.promise);
  const rejected = [
    catalogApi.lyrics('metadata-errors', undefined, 'qq'),
    catalogApi.lyrics('metadata-errors', undefined, 'qq'),
  ].map(promise => assert.rejects(promise, error => error instanceof CatalogRequestError && error.status === 503));
  first.resolve(Response.json({ error: 'unavailable' }, { status: 503 }));
  await Promise.all(rejected);
  assert.equal(fetch.mock.callCount(), 1);
  const network = new Error('network unavailable');
  fetch.mock.mockImplementation(async () => { throw network; });
  await assert.rejects(catalogApi.lyrics('metadata-errors', undefined, 'qq'), error => error === network);
  fetch.mock.mockImplementation(async () => Response.json(lyrics('recovered')));
  assert.deepEqual(await catalogApi.lyrics('metadata-errors', undefined, 'qq'), lyrics('recovered'));
  assert.equal(fetch.mock.callCount(), 3);
});

test('the resolved metadata cache is bounded and keeps recently used entries', async t => {
  const fetch = mockFetch(t, async url => Response.json(lyrics(url.searchParams.get('id')!)));
  for (let index = 0; index < 64; index += 1) await catalogApi.lyrics(`capacity-${index}`, undefined, 'qq');
  assert.equal(fetch.mock.callCount(), 64);
  await catalogApi.lyrics('capacity-0', undefined, 'qq');
  await catalogApi.lyrics('capacity-64', undefined, 'qq');
  await catalogApi.lyrics('capacity-0', undefined, 'qq');
  assert.equal(fetch.mock.callCount(), 65, 'the recently read oldest result stays available');
  await catalogApi.lyrics('capacity-1', undefined, 'qq');
  assert.equal(fetch.mock.callCount(), 66, 'the least recently used result was evicted');
});

test('in-flight capacity does not cancel active consumers or retain additional pending keys', async t => {
  const response = deferred<Response>();
  const signals: AbortSignal[] = [];
  const fetch = mockFetch(t, async (_url, signal) => { signals.push(signal!); return response.promise; });
  const pending = Array.from({ length: 64 }, (_, index) => catalogApi.lyrics(`inflight-${index}`, undefined, 'qq'));
  pending.push(catalogApi.lyrics('inflight-0', undefined, 'qq'));
  assert.equal(fetch.mock.callCount(), 64, 'existing keys still deduplicate at capacity');
  pending.push(catalogApi.lyrics('overflow-inflight', undefined, 'qq'));
  pending.push(catalogApi.lyrics('overflow-inflight', undefined, 'qq'));
  assert.equal(fetch.mock.callCount(), 66, 'additional keys bypass the full in-flight cache');
  assert.ok(signals.every(signal => !signal.aborted));
  response.resolve(Response.json(lyrics('resolved')));
  await Promise.all(pending);
});

test('stream URLs and account-dependent catalog resources remain uncached', async t => {
  const fetch = mockFetch(t, async url => {
    if (url.pathname.endsWith('/song')) return Response.json({ url: 'https://example.test/stream' });
    return Response.json({ tracks: [] });
  });
  await Promise.all([
    catalogApi.songSource('uncached-stream', undefined, 'standard', 'qq'),
    catalogApi.songSource('uncached-stream', undefined, 'standard', 'qq'),
    catalogApi.dailySongs(),
    catalogApi.dailySongs(),
  ]);
  assert.equal(fetch.mock.callCount(), 4);
});
