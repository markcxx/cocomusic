import { CatalogError, respond } from '@/server/music';
import { getPlatformAnnualReport } from '@/server/user-data/platform-annual-report';

export const dynamic = 'force-dynamic';

/** GET ?source=netease|qq[&year=2025]. Without a year, returns the latest available report. */
export function GET(request: Request) {
  return respond(async () => {
    const query = new URL(request.url).searchParams;
    const source = query.get('source');
    if (source !== 'netease' && source !== 'qq') throw new CatalogError('该平台暂不支持查询年度听歌报告', 400);
    const rawYear = query.get('year');
    const year = rawYear === null ? undefined : Number(rawYear);
    if (rawYear !== null && (!/^\d{4}$/.test(rawYear) || Number(rawYear) < 2000 || Number(rawYear) > 2100)) {
      throw new CatalogError('年份参数无效', 400);
    }
    return getPlatformAnnualReport(source, year);
  });
}
