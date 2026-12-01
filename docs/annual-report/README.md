# CoCo 年度听歌报告 · 海报素材

[12 张效果总览](overview.webp)

每页为 900 × 1600、9∶16 的 WebP。 `art/` 是可直接叠加文字的无字插画，`examples/` 展示同一插画叠加品牌、排版和虚构数据后的效果。文件同名，可按编号配对。网页数据取自 `GET /api/me/insights` 的 `report`，字段对应项目中的 `AnnualReport`。

| 章节 | 画面 | 数据字段 |
| --- | --- | --- |
| 年度封面 | [无字底图](art/01-cover.webp) · [排版样张](examples/01-cover.webp) | year |
| 播放总量与估算时长 | [无字底图](art/02-listening.webp) · [排版样张](examples/02-listening.webp) | totalMinutes、totalPlays |
| 曲库广度 | [无字底图](art/03-library.webp) · [排版样张](examples/03-library.webp) | uniqueTracks、uniqueArtists |
| 听歌天数 | [无字底图](art/04-days.webp) · [排版样张](examples/04-days.webp) | activeDays、longestStreak |
| 月度走势 | [无字底图](art/05-months.webp) · [排版样张](examples/05-months.webp) | monthly、busiestMonth |
| 最热闹的一天 | [无字底图](art/06-peak-day.webp) · [排版样张](examples/06-peak-day.webp) | busiestDay.date、count、topTitle |
| 常听时段 | [无字底图](art/07-hours.webp) · [排版样张](examples/07-hours.webp) | hourly、peakHour、chronotype |
| 深夜单曲 | [无字底图](art/08-night.webp) · [排版样张](examples/08-night.webp) | lateNightTrack.playedAt、title、artist |
| 年度单曲 | [无字底图](art/09-song.webp) · [排版样张](examples/09-song.webp) | topTrack.title、artist、count、firstPlayedAt |
| 年度歌手 | [无字底图](art/10-artist.webp) · [排版样张](examples/10-artist.webp) | topArtist.name、songCount、count |
| 音源分布 | [无字底图](art/11-sources.webp) · [排版样张](examples/11-sources.webp) | platforms[].label、count、share |
| 听歌人格 | [无字底图](art/12-persona.webp) · [排版样张](examples/12-persona.webp) | persona.title、subtitle、tags |

## 排版与数据

- 品牌沿用项目的 `BrandMark`，紫色图标来自 `public/images/logo.svg`，字标使用 `public/fonts/Geo-Regular.ttf` 排「CoCo」。样张的品牌左上角位于画布宽度的 6.4%、高度的 3%。
- 中文主标题用宋体，说明文字用无衬线体。横向留白约 7%，章名和主数据主要占用画布上方 10% 至 38%。夜景与舞台两页用浅色字。年度单曲、歌手和人格页可将较长名称换为两行，说明文字随主标题下移。
- 年份、单位、图表、歌手与歌曲名均可由网页独立渲染。月度页使用 12 个月的播放次数，音源页使用 `share × 100` 显示百分比。常听时段取峰值小时，深夜单曲显示该次播放的本地时间。
- `totalMinutes` 按播放曲长累计，展示为估算。零播放的年份展示空状态。缺少年度单曲、歌手、最热闹的一天或凌晨记录时，可跳过对应页。人格文案和标签取该年度的本地报告。
