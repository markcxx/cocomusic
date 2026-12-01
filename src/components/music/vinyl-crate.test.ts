import assert from 'node:assert/strict';
import test from 'node:test';
import type { Track } from '@/types/music';
import { buildCrateRecords, extractFormatBadge, sortCrateRecords, type CrateColorSample } from './vinyl-crate';

const track = (overrides: Partial<Track> & { id: string; title: string; artist: string }): Track => ({
  coverSeed: overrides.id,
  ...overrides,
});

test('buildCrateRecords groups tracks by albumId and album name while keeping albumless tracks as singles', () => {
  const tracks: Track[] = [
    track({ id: '1', title: '水星记', artist: '郭顶', album: '飞行器的执行周期', albumId: 'alb-1', source: 'netease', duration: 325 }),
    track({ id: '2', title: '凄美地', artist: '郭顶', album: '飞行器的执行周期', albumId: 'alb-1', source: 'netease', duration: 250 }),
    track({ id: '3', title: '独立单曲 A', artist: '某歌手', duration: 180 }),
    track({ id: '4', title: '独立单曲 B', artist: '另一歌手', duration: 210 }),
    track({ id: '5', title: '本地轨 1', artist: '周杰伦', album: '七里香', localId: 'l1', duration: 299 }),
    track({ id: '6', title: '本地轨 2', artist: '周杰伦', album: ' 七里香 ', localId: 'l2', duration: 240 }),
  ];

  const formats = new Map([['5', 'FLAC'], ['6', 'FLAC']]);
  const records = buildCrateRecords(tracks, formats);

  assert.equal(records.length, 4);
  assert.equal(records[0].title, '飞行器的执行周期');
  assert.equal(records[0].tracks.length, 2);
  assert.equal(records[0].totalDuration, 575);
  assert.equal(records[0].isSingle, false);

  assert.equal(records[1].title, '独立单曲 A');
  assert.equal(records[1].isSingle, true);

  assert.equal(records[2].title, '独立单曲 B');
  assert.equal(records[2].isSingle, true);

  assert.equal(records[3].title, '七里香');
  assert.equal(records[3].tracks.length, 2);
  assert.equal(records[3].formatBadge, 'FLAC');
});

test('sortCrateRecords orders chromatic covers by hue and places monochrome covers at the tail', () => {
  const records = buildCrateRecords([
    track({ id: 'a', title: 'Blue', artist: 'A', cover: 'blue.jpg' }),
    track({ id: 'b', title: 'Grey', artist: 'B', cover: 'grey.jpg' }),
    track({ id: 'c', title: 'Red', artist: 'C', cover: 'red.jpg' }),
    track({ id: 'd', title: 'Green', artist: 'D', cover: 'green.jpg' }),
  ]);

  const samples = new Map<string, CrateColorSample>([
    ['blue.jpg', { hue: 220, saturation: 0.7, lightness: 0.5, rgb: '40, 100, 220' }],
    ['grey.jpg', { hue: 10, saturation: 0.05, lightness: 0.6, rgb: '150, 150, 150' }],
    ['red.jpg', { hue: 5, saturation: 0.8, lightness: 0.5, rgb: '220, 40, 40' }],
    ['green.jpg', { hue: 130, saturation: 0.65, lightness: 0.5, rgb: '40, 190, 80' }],
  ]);

  const sorted = sortCrateRecords(records, 'color', samples);
  assert.deepEqual(sorted.map(r => r.title), ['Red', 'Green', 'Blue', 'Grey']);
});

test('extractFormatBadge returns uppercase audio extension', () => {
  assert.equal(extractFormatBadge('/Music/album/track.flac'), 'FLAC');
  assert.equal(extractFormatBadge('C:\\Songs\\demo.mp3'), 'MP3');
  assert.equal(extractFormatBadge('/Music/noext'), undefined);
});
