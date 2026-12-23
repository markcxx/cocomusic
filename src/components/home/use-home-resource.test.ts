import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { clearHomeResourceCache, useHomeResource } from './use-home-resource';
import { getHomeResourceKeys } from './home-resource-cache';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type ProbeProps = { keyId: string; load: (signal: AbortSignal) => Promise<string>; sessionRevision?: number };
function Probe({ keyId, load }: ProbeProps) {
  const resource = useHomeResource(keyId, load);
  return createElement('div', null,
    createElement('span', null, resource.data ?? (resource.loading ? 'loading' : resource.error)),
    createElement('button', { onClick: resource.retry }, 'retry'),
  );
}
const shown = (root: ReactTestRenderer) => root.root.findByType('span').children.join('');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('fresh home results are reused on return and a changed account/session key stays isolated', async () => {
  clearHomeResourceCache();
  let calls = 0;
  const load = async () => `value-${++calls}`;
  let root!: ReactTestRenderer;
  await act(async () => { root = create(createElement(Probe, { keyId: 'qq:session-1:user:featured', load })); });
  assert.equal(shown(root), 'value-1');
  assert.equal(calls, 1);
  await act(async () => root.unmount());

  await act(async () => { root = create(createElement(Probe, { keyId: 'qq:session-1:user:featured', load })); });
  assert.equal(shown(root), 'value-1');
  assert.equal(calls, 1, 'returning inside the short cache window avoids another request');
  await act(async () => root.update(createElement(Probe, { keyId: 'qq:session-2:other-user:featured', load })));
  assert.equal(shown(root), 'value-2');
  assert.equal(calls, 2, 'a new account session never sees the previous result');
  await act(async () => root.unmount());
});

test('a late response after a key change is aborted and cannot populate the new session cache', async () => {
  clearHomeResourceCache();
  const old = deferred<string>();
  const signals: AbortSignal[] = [];
  let root!: ReactTestRenderer;
  const oldLoad = (signal: AbortSignal) => { signals.push(signal); return old.promise; };
  const newLoad = async () => 'new';
  await act(async () => { root = create(createElement(Probe, { keyId: 'qq:session-1:user:featured', load: oldLoad })); });
  await act(async () => root.update(createElement(Probe, { keyId: 'qq:session-2:other-user:featured', load: newLoad })));
  assert.equal(signals[0].aborted, true);
  assert.equal(shown(root), 'new');
  await act(async () => old.resolve('stale-old-user'));
  assert.equal(shown(root), 'new');
  await act(async () => root.unmount());
});

test('public shelves keep one request across account-session changes on the same platform', async () => {
  clearHomeResourceCache();
  let calls = 0;
  const load = async () => `public-${++calls}`;
  const view = (sessionRevision: number) => {
    const keys = getHomeResourceKeys('qq', sessionRevision, `listener-${sessionRevision}`, '2026-12-20', 0);
    return createElement(Probe, { keyId: keys.artists, load, sessionRevision });
  };
  let root!: ReactTestRenderer;
  await act(async () => { root = create(view(1)); });
  assert.equal(shown(root), 'public-1');
  await act(async () => root.update(view(2)));
  assert.equal(shown(root), 'public-1');
  assert.equal(calls, 1, 'an account transition does not restart platform-only resources');
  await act(async () => root.unmount());
});

test('home resource keys scope public shelves to platform and featured feed to listener session', () => {
  const first = getHomeResourceKeys('qq', 1, 'listener-a', '2026-12-20', 0);
  const rechecked = getHomeResourceKeys('qq', 2, 'listener-a', '2026-12-20', 0);
  const otherListener = getHomeResourceKeys('qq', 3, 'listener-b', '2026-12-20', 0);
  const otherPlatform = getHomeResourceKeys('netease', 3, 'listener-b', '2026-12-20', 0);
  assert.equal(first.newReleases, rechecked.newReleases);
  assert.equal(first.artists, rechecked.artists);
  assert.notEqual(first.featured, rechecked.featured);
  assert.notEqual(rechecked.featured, otherListener.featured);
  assert.notEqual(otherListener.artists, otherPlatform.artists);
});

test('manual retry refreshes cached home data and keeps that data visible while pending', async () => {
  clearHomeResourceCache();
  let calls = 0;
  const next = deferred<string>();
  const load = () => {
    calls += 1;
    return calls === 1 ? Promise.resolve('cached') : next.promise;
  };
  let root!: ReactTestRenderer;
  await act(async () => { root = create(createElement(Probe, { keyId: 'qq:session:user:featured', load })); });
  assert.equal(shown(root), 'cached');
  await act(async () => root.root.findByType('button').props.onClick());
  assert.equal(calls, 2);
  assert.equal(shown(root), 'cached', 'a refresh does not blank the current home shelf');
  await act(async () => next.resolve('fresh'));
  assert.equal(shown(root), 'fresh');
  await act(async () => root.unmount());
});

test('changing featured batches repeatedly keeps the visible public shelves populated', async () => {
  clearHomeResourceCache();
  const calls = { artists: 0, releases: 0 };
  const loadArtists = async () => { calls.artists += 1; return 'artists'; };
  const loadReleases = async () => { calls.releases += 1; return 'releases'; };
  const view = (batch: number) => createElement('section', null,
    createElement(Probe, { keyId: `qq:session:user:featured:${batch}`, load: async () => `batch-${batch}` }),
    createElement(Probe, { keyId: 'qq:artists', load: loadArtists }),
    createElement(Probe, { keyId: 'qq:new-releases', load: loadReleases }),
  );
  let root!: ReactTestRenderer;
  await act(async () => { root = create(view(0)); });
  for (let batch = 1; batch <= 30; batch += 1) {
    await act(async () => root.update(view(batch)));
    assert.deepEqual(root.root.findAllByType('span').map(node => node.children.join('')), [`batch-${batch}`, 'artists', 'releases']);
  }
  assert.deepEqual(calls, { artists: 1, releases: 1 });
  await act(async () => root.unmount());
});
