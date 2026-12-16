<p align="center">
  <img src="public/images/logo.svg" width="96" height="96" alt="CoCo Music" />
</p>

<h1 align="center">CoCo Music</h1>

<p align="center">一个开源的多平台桌面音乐播放器。</p>

<p align="center">
  网易云音乐 · QQ 音乐 · 酷狗音乐 · 酷狗概念版<br />
  macOS · Windows · Linux
</p>

<p align="center">
  <a href="https://cocomusic.cn">官方网站</a> ·
  <a href="https://github.com/markcxx/cocomusic/releases">下载安装</a> ·
  <a href="#功能特性">功能特性</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="https://github.com/markcxx/cocomusic/issues">反馈问题</a>
</p>

<p align="center">
  <a href="https://github.com/markcxx/cocomusic/releases/latest"><img src="https://img.shields.io/github/v/release/markcxx/cocomusic?label=version&amp;color=7152A5" alt="最新版本" /></a>
  <a href="https://github.com/markcxx/cocomusic/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/markcxx/cocomusic/ci.yml?branch=main&amp;label=CI&amp;logo=githubactions&amp;logoColor=white" alt="CI 状态" /></a>
  <a href="https://github.com/markcxx/cocomusic/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/markcxx/cocomusic/release.yml?label=release&amp;logo=githubactions&amp;logoColor=white" alt="发布构建状态" /></a>
  <a href="https://github.com/markcxx/cocomusic/releases"><img src="https://img.shields.io/github/downloads/markcxx/cocomusic/total?color=7152A5" alt="累计下载量" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/markcxx/cocomusic?color=7152A5" alt="GPL-3.0 许可证" /></a>
</p>

<p align="center">
  <a href="#下载安装"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-7152A5" alt="支持 macOS、Windows 和 Linux" /></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/dependency-version/markcxx/cocomusic/dev/electron?label=Electron&amp;logo=electron&amp;logoColor=white&amp;color=47848F" alt="Electron 版本" /></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/dependency-version/markcxx/cocomusic/next?label=Next.js&amp;logo=nextdotjs&amp;logoColor=white&amp;color=111111" alt="Next.js 版本" /></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/dependency-version/markcxx/cocomusic/react?label=React&amp;logo=react&amp;logoColor=white&amp;color=149ECA" alt="React 版本" /></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/dependency-version/markcxx/cocomusic/dev/typescript?label=TypeScript&amp;logo=typescript&amp;logoColor=white&amp;color=3178C6" alt="TypeScript 版本" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/minimal-home.webp" alt="CoCo Music 简约浅色首页（网易云音乐）" />
</p>

## 功能特性

### 多平台曲库与跨源播放

接入 **网易云音乐、QQ 音乐、酷狗音乐与酷狗概念版**，顶栏即可直接切换。各平台独立扫码登录并自动续期，切平台不会打断当前播放队列，队列中的每首歌仍按原来源播放。

- **各平台首页与推荐**：网易云每日推荐 / 雷达歌单 / 场景歌单 / 私人 FM，QQ 音乐猜你喜欢 / 每日 30 首 / 百万收藏 / 新歌推荐，酷狗与概念版每日推荐 / 随心漫游；酷狗概念版另支持会员状态查询、每日权益领取与自动签到。
- **灰歌匹配与试听续播**：可选开启跨平台匹配可播音源，以及将试听片段自动匹配为其他平台的完整版并从当前进度续播（默认关闭，可指定优先平台或自动优先有会员权益的平台）。
- **浏览与搜索**：歌单广场、排行榜、歌手多维筛选目录（地区 / 类型 / 流派 / 首字母）、歌手热门曲目 / 专辑 / MV / 简介；单曲、歌单、专辑、歌手、MV 分栏搜索，支持热搜、联想建议、搜索历史，以及在搜索页独立切换搜索源。

### 五种窗口外观

- **简约**：默认风格，浅灰底配白卡片，层级清楚。
- **Fluent**：Windows 11 分层与亚克力风格，侧栏支持展开、图标栏与覆盖模式，底部播放栏自动跟随当前封面取色。
- **分区玻璃质感**：侧栏与内容区分区磨砂，macOS 通过原生模块实现分区模糊。
- **毛玻璃**：内置 9 款渐变预设，支持自定义本地壁纸，背景模糊、遮罩、窗口与面板不透明度独立调节。
- **透明窗口**：窗口直接透出桌面壁纸与下层窗口（涉及透明窗口的切换需重启生效）。

支持浅色、深色与跟随系统，主题色可固定或跟随专辑封面动态变化，并提供界面缩放与减弱动态效果选项。

### 歌词页、可视化与封面流

- **布局与背景**：提供标准、居中、纯歌词三种布局，背景支持流体动态、封面模糊、纯色，以及将封面铺满舞台的「沉浸封面」模式。
- **歌词交互**：逐字卡拉 OK 流光、长音微上浮、间奏呼吸点、双语翻译与时间偏移；手动滚动歌词时自动吸附「寻句标尺」点击即播；拖动进度条可实时预览歌词并标注副歌 / 试听区间；支持「只听高潮」模式，从副歌起播并在片段结束后自动切歌。
- **封面流切歌**：点击歌词页封面展开三维唱片队列，支持滚轮、拖拽和方向键翻碟，点击中央封面切歌，按 `Esc` 返回。
- **八种实时音频可视化**：细线频谱、柔光波、镜面倒影、经典唱片（可叠加细线频谱或柔光波）、跳动旋律、迷幻水波、动感音阶，以及基于 WebGL / Three.js 的三维「星河漫游」（不支持 WebGL 或开启减弱动态效果时自动回退）。桌面端直接读取实际音频输出流驱动。

### 实体黑胶唱片架与唱片箱

「我喜欢」、本地音乐和本地歌单除了常规列表，还可切换为实体黑胶视图，将歌曲按专辑收进黑胶封套：

- **唱片架**：整面架子陈列，悬停时唱片向上滑出并透出封面光晕，点击展开曲目清单。
- **唱片箱**：带纵深堆叠，支持滚轮或方向键翻碟，右侧同步显示曲目并一键落针播放。
- 支持默认、大碟优先和按封面主色相排列的「虹色墙」排序；专辑详情页头图也提供可点击播放的交互式黑胶封面。

### 听歌印记与年度报告

本地 SQLite 自动汇总四大在线平台与本地音频的播放轨迹：

- **听歌印记**：支持全部、今年、近 30 天、近 7 天四档时间维度，提供累计时长、每日播放与时长双轴趋势、24 小时活跃节律及音源占比；已登录网易云音乐或 QQ 音乐时，还可查看对应账号的历年官方听歌数据。
- **12 章节年度听歌报告**：内置 12 套 9:16 主题插画（年度封面、听歌时长、曲库广度、听歌天数、月度走势、最热闹的一天、常听时段、深夜单曲、年度单曲、年度歌手、音源分布、听歌人格），任意一页均可导出高清 PNG 海报。

### 桌面集成

- **桌面歌词**：提供经典描边悬浮与「灵动胶囊」双形态，支持锁定鼠标穿透、单双行、翻译、逐字高亮及样式自定义；灵动胶囊悬停时向两侧展开控制按钮。
- **迷你播放器**：收成小胶囊保留旋转封面、滚动歌词和环形进度播放键，拖到屏幕边缘自动磁吸收成旋转的「黑胶耳」。
- **系统级歌词**：macOS 支持顶部菜单栏滚动歌词与悬停快捷控制；Windows 原生任务栏嵌入歌词，跟随系统浅 / 深色、自动避让系统控件，悬停展开播放控制，任务栏缩略图带封面与控制按钮。
- 支持应用内与全局快捷键自定义、系统托盘、开机启动、后台播放和切歌通知。

### 本地音乐、混合歌单、MV 与下载

- **本地音乐与混合歌单**：文件夹递归扫描、拖拽导入与系统「打开方式」，自动读取音频标签、内嵌封面、毫秒级 SYLT 同步歌词与同名 `.lrc`。本地歌单支持混合收录四平台歌曲和本地音频，并可粘贴分享链接一键导入。
- **MV 与评论**：支持网易云、QQ 音乐、酷狗关联 MV 及 MV 榜单 / 地区筛选，观看 MV 自动暂停音乐、退出恢复原进度，支持清晰度、倍速、画中画与全屏；歌曲、歌单、专辑均支持评论浏览，网易云和 QQ 音乐支持发表评论与回复，歌词页下滑即可切到评论区。
- **音质核验与下载**：单曲和批量下载前核验当前账号真实可用音质，默认不静默保存试听片段（可选允许降级或保存试听并在文件名标记），并发下载自动写入歌曲信息、封面及 `.lrc` 歌词。
- **播放与数据**：切歌淡入淡出、倍速播放、指定音频输出设备、断点记忆队列与进度、大歌单后台补齐；曲库、歌单、下载记录与统计使用 SQLite 存储，支持备份恢复与带 SHA-256 校验的应用内更新。

## 界面预览

### 外观风格与多平台

![QQ 音乐 · Fluent 浅色首页与封面取色播放栏](docs/screenshots/fluent-home.webp)

![酷狗概念版 · Fluent 深色模式](docs/screenshots/fluent-dark.webp)

![分区玻璃质感外观](docs/screenshots/glass-texture.webp)

![原生透明窗口外观](docs/screenshots/transparent-window.webp)

<details>
<summary>更多外观、换肤面板与设置页</summary>

![简约深色首页](docs/screenshots/minimal-dark.webp)

![Fluent 紧凑图标导航栏](docs/screenshots/fluent-navigation-compact.webp)

![毛玻璃浅色首页](docs/screenshots/glass-home.webp)

![9 款预设换肤面板](docs/screenshots/skin-panel.jpg)

![设置页面](docs/screenshots/settings-appearance.jpg)

</details>

### 歌词页、可视化与封面流

![封面流：三维翻碟浏览播放队列](docs/screenshots/cover-flow.png)

![经典黑胶唱片与底部细线频谱](docs/screenshots/lyrics-vinyl.png)

![星河漫游 3D 歌词场景](docs/screenshots/lyrics-roaming.png)

<details>
<summary>八种音频可视化与更多歌词布局</summary>

| 细线频谱 | 柔光波 |
| --- | --- |
| ![细线频谱](docs/screenshots/lyrics-lines.png) | ![柔光波](docs/screenshots/lyrics-glow.png) |

| 镜面倒影 | 经典唱片 |
| --- | --- |
| ![镜面倒影](docs/screenshots/lyrics-mirror.png) | ![经典唱片](docs/screenshots/lyrics-vinyl.png) |

| 跳动旋律 | 迷幻水波 |
| --- | --- |
| ![跳动旋律](docs/screenshots/lyrics-melody.png) | ![迷幻水波](docs/screenshots/lyrics-ripple.png) |

| 动感音阶 | 星河漫游 |
| --- | --- |
| ![动感音阶](docs/screenshots/lyrics-scale.png) | ![星河漫游](docs/screenshots/lyrics-roaming.png) |

![流体动态背景与同步歌词](docs/screenshots/lyrics-fluid.png)

![居中歌词布局](docs/screenshots/lyrics-centered.jpg)

![纯歌词布局](docs/screenshots/lyrics-only.jpg)

</details>

### 黑胶唱片架与唱片箱

![实体黑胶唱片架视图](docs/screenshots/vinyl-shelf.webp)

![纵深唱片箱翻碟视图](docs/screenshots/vinyl-crate.webp)

### 听歌印记与年度报告

![听歌印记跨平台统计面板](docs/screenshots/insights.webp)

![12 章节年度听歌报告海报总览](docs/annual-report/overview.webp)

### 桌面歌词、迷你播放器与任务栏

![灵动胶囊桌面歌词与悬停控制](docs/screenshots/island-lyrics.webp)

![迷你播放器](docs/screenshots/mini-player.jpg)

<details>
<summary>经典桌面歌词、macOS 菜单栏与 Windows 任务栏歌词</summary>

![桌面歌词独立透明窗口](docs/screenshots/desktop-lyrics-current.png)

![macOS 菜单栏歌词](docs/screenshots/macos-menubar-current.png)

![Windows 浅色任务栏歌词](docs/screenshots/taskbar-lyrics-light.png)

![Windows 深色任务栏歌词](docs/screenshots/taskbar-lyrics-dark.png)

![Windows 任务栏歌词悬停播放控制](docs/screenshots/taskbar-lyrics-controls.png)

</details>

### MV、歌单、本地音乐与下载

![MV 榜单与地区筛选](docs/screenshots/mv-discover.webp)

<details>
<summary>MV 播放、评论、酷狗概念版权益、本地音乐与下载核验</summary>

![MV 播放器与同页评论](docs/screenshots/mv-player.jpg)

![歌曲评论](docs/screenshots/comments-current.jpg)

![酷狗概念版会员与每日自动签到](docs/screenshots/concept-membership.jpg)

![本地音乐曲库](docs/screenshots/local-library.jpg)

![粘贴分享链接导入歌单](docs/screenshots/playlist-import.jpg)

![下载前音质核验与歌词选项](docs/screenshots/download-quality-current.jpg)

![下载管理](docs/screenshots/downloads-manager.jpg)

</details>

## 下载安装

前往 [官网下载页](https://cocomusic.cn/download) 或 [GitHub Releases](https://github.com/markcxx/cocomusic/releases) 获取对应系统的安装包：

| 系统 | 架构 | 安装包格式 |
| --- | --- | --- |
| macOS | Apple Silicon / Intel | DMG、ZIP |
| Windows | x64 | EXE 安装程序 |
| Linux | x64 | AppImage、DEB |

安装包尚未进行开发者代码签名，首次打开可能会出现系统安全提示。系统窗口效果因平台而异，Linux 桌面歌词的置顶与鼠标穿透能力取决于具体的桌面环境。

## 本地开发

需要 npm 和符合 [package.json](package.json) 中 `engines.node` 要求的 Node.js。

```bash
git clone https://github.com/markcxx/cocomusic.git
cd cocomusic
npm ci
npm run dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动桌面开发环境，支持热更新 |
| `npm run dev:web` | 预览网页界面（`127.0.0.1:3457`） |
| `npm run typecheck` | 运行应用与 Electron 类型检查 |
| `npm run lint` | 运行 ESLint 代码检查 |
| `npm test` | 运行单元测试与集成测试 |
| `npm run build` | 构建 Electron 主进程与 Next.js 产物 |
| `npm run dist:mac` | 打包 macOS 安装包 |
| `npm run dist:win` | 打包 Windows 安装包 |
| `npm run dist:linux` | 打包 Linux 安装包 |

系统窗口材质、文件选择、音频输出流与全局快捷键等能力依赖桌面端环境。各平台正式安装包由 GitHub Actions 自动构建并发布至 Releases。

## 反馈与参与

欢迎提交 [Issue](https://github.com/markcxx/cocomusic/issues) 或 Pull Request。反馈问题时请附上应用版本号、操作系统及复现步骤。

## 致谢

感谢 [LINUX DO](https://linux.do/) 社区对开源分享的支持。

## 许可证与声明

本项目基于 [GNU GPL v3.0](LICENSE) 协议开源。

CoCo Music 是独立开发的第三方客户端，与所接入音乐平台无官方隶属或合作关系。音乐、封面及歌词等内容归各自权利人所有；可播放范围、下载权限与音质取决于各平台授权、账号权益及地区限制。
