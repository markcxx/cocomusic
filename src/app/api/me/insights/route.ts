import type { NextRequest } from 'next/server';
import { database } from '@/server/db/database';
import { CatalogError, respond } from '@/server/music';
import { getListeningInsights } from '@/server/user-data/insights';
import type { InsightsRange } from '@/server/user-data/types';

export const dynamic = 'force-dynamic';

const VALID_RANGES = new Set<InsightsRange>(['7d', '30d', 'year', 'all']);

/**
 * Local cross-platform listening footprint & annual report.
 * GET ?year=2026&range=all → { summary, years, report, isYearEndSeason }
 */
export function GET(request: NextRequest) {
  return respond(async () => {
    const rawYear = request.nextUrl.searchParams.get('year');
    let year: number | undefined;
    if (rawYear !== null) {
      const parsed = Number(rawYear);
      if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
        throw new CatalogError('年份参数无效', 400);
      }
      year = parsed;
    }
    const rawRange = request.nextUrl.searchParams.get('range');
    let range: InsightsRange = 'all';
    if (rawRange !== null) {
      if (!VALID_RANGES.has(rawRange as InsightsRange)) {
        throw new CatalogError('时间范围参数无效', 400);
      }
      range = rawRange as InsightsRange;
    }
    return getListeningInsights(database(), year, Date.now(), range);
  });
}
