import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '@/server/music/session';
import { GET } from './route.ts';

const get = (query: string) => GET(new Request(`http://localhost/api/me/insights/platform?${query}`));

test('platform reports use the current session and return null for an unavailable year', async t => {
  const login = t.mock.method(session, 'get', () => undefined);
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.match(url, /\/eapi\/content\/activity\/listen\/data\/year\/report$/);
    return Response.json({
      code: 200,
      data: { yearItems: [{ year: 2024, playNum: 0, playDuration: 0 }, { year: 2025, playNum: 8, playDuration: 1234, internalId: 'private' }] },
    });
  });

  assert.equal((await get('source=kugou')).status, 400);
  assert.equal((await get('source=netease&year=1e3')).status, 400);
  assert.equal((await get('source=netease')).status, 401);
  assert.equal((await get('source=qq')).status, 401);
  assert.equal(upstream.mock.callCount(), 0);

  login.mock.mockImplementation(() => ({ cookie: { MUSIC_U: 'test' }, savedAt: 0 }));
  const expectedHistory = [
    { year: 2024, listenSeconds: 0, listenCount: 0 },
    { year: 2025, listenSeconds: 1234, listenCount: 8 },
  ];
  const latest = await get('source=netease');
  assert.equal(latest.status, 200);
  assert.equal(latest.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await latest.json(), {
    source: 'netease', years: [2025, 2024], yearlyHistory: expectedHistory, report: { year: 2025, listenSeconds: 1234, listenCount: 8 },
  });
  assert.deepEqual(await (await get('source=netease&year=2024')).json(), {
    source: 'netease', years: [2025, 2024], yearlyHistory: expectedHistory, report: { year: 2024, listenSeconds: 0, listenCount: 0 },
  });
  assert.deepEqual(await (await get('source=netease&year=2026')).json(), {
    source: 'netease', years: [2025, 2024], yearlyHistory: expectedHistory, report: null,
  });
});

test('netease report enriches personal play history and account stats strictly for the signed-in uid', async t => {
  t.mock.method(session, 'get', () => ({
    cookie: { MUSIC_U: 'me-cookie' },
    savedAt: 0,
    profile: { id: '42', source: 'netease' as const, nickname: '听众', vipType: 11 },
  }));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/eapi/content/activity/listen/data/year/report')) {
      return Response.json({
        code: 200,
        data: { yearItems: [{ year: 2025, playNum: 120, playDuration: 24000 }] },
      });
    }
    if (url.endsWith('/weapi/v1/play/record')) {
      return Response.json({
        code: 200,
        allData: [{ playCount: 36, score: 100, song: { id: 1001, name: '七里香', ar: [{ id: 1, name: '周杰伦' }], al: { id: 2, name: '七里香' }, dt: 299000 } }],
        weekData: [{ playCount: 0, score: 88, song: { id: 1002, name: '晴天', ar: [{ id: 1, name: '周杰伦' }], al: { id: 3, name: '叶惠美' }, dt: 269000 } }],
      });
    }
    if (url.endsWith('/weapi/v1/user/detail/42')) {
      return Response.json({ code: 200, listenSongs: 5200, createDays: 1460, level: 9 });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  });

  const res = await get('source=netease');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.personal.listenSongs, 5200);
  assert.equal(body.personal.accountDays, 1460);
  assert.equal(body.personal.level, 9);
  assert.equal(body.personal.allTimeTracks[0].track.title, '七里香');
  assert.equal(body.personal.allTimeTracks[0].playCount, 36);
  assert.equal(body.personal.weekTracks[0].track.title, '晴天');
  assert.equal(body.personal.weekTracks[0].playCount, undefined);
  assert.equal(body.personal.weekTracks[0].score, 88);
});
