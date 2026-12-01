'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { AlignCenter, Bold, Highlighter, Languages, LockOpen, Mic2, Palette, Pause, PenLine, Rows2, SkipBack, SkipForward, Sparkles, Type } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { Button, toast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { desktopLyricColor, LYRIC_COLORS, settings, useSettings } from '@/lib/settings';
import { ThemeColorControl } from '../ColorPicker';
import { ChoiceExpander, Range, Row, Section, Switch } from '../controls';
import { isDesktop, keysOf, setter } from '../shared';
import styles from '../Settings.module.css';

const LYRIC_PRESETS = (Object.keys(LYRIC_COLORS) as Array<keyof typeof LYRIC_COLORS>).map(id => ({ label: LYRIC_COLORS[id].label, color: LYRIC_COLORS[id].to }));

/** Interactive Dynamic Island preview inside 设置 › 桌面歌词 (hover to experience spring expansion). */
function IslandPreview({
  from,
  to,
  weight,
  fontSize,
  align,
  karaoke,
  secondLine,
  showTranslation,
  reduceMotion,
}: {
  from: string;
  to: string;
  weight: number;
  fontSize: number;
  align: 'left' | 'center' | 'right';
  karaoke: boolean;
  secondLine: 'translation' | 'next' | 'none';
  showTranslation: boolean;
  reduceMotion: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const subText = secondLine === 'none'
    ? ''
    : secondLine === 'translation' && showTranslation
      ? 'Hard to forget the first time I saw you'
      : '一双迷人的眼睛';

  return (
    <div
      className={cn(styles.lyricPreview, styles.lyricPreviewIslandStage)}
      style={{ '--from': from, '--to': to, '--weight': weight, '--size': `${Math.min(fontSize, 40)}px` } as CSSProperties}
    >
      <motion.div
        layout
        className={cn(styles.islandDemo, expanded && styles.islandDemoExpanded)}
        transition={reduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
        onMouseEnter={() => setExpanded(true)}
        onMouseLeave={() => setExpanded(false)}
      >
        <span className={styles.islandDemoGlow} aria-hidden />
        <div className={styles.islandDemoMain}>
          <span className={cn(styles.islandDemoDisc, !reduceMotion && styles.islandDemoSpin)} aria-hidden>
            <span className={styles.islandDemoArt} />
            <span className={styles.islandDemoHole} />
          </span>

          <div className={styles.islandDemoText} style={{ textAlign: align }}>
            <p className={styles.islandDemoPrimary}>
              <span className={styles.islandDemoBase}>难以忘记初次见你</span>
              <span className={styles.islandDemoFill} style={{ clipPath: `inset(0 ${karaoke ? 42 : 0}% 0 0)` }} aria-hidden>难以忘记初次见你</span>
            </p>
            {(expanded || subText) && (
              <p className={styles.islandDemoSub}>{subText || '情非得已 · 庾澄庆'}</p>
            )}
          </div>

          <div className={styles.islandDemoRight}>
            <span className={cn(styles.islandDemoWave, !reduceMotion && styles.islandDemoWaveLive)} aria-hidden>
              <i /><i /><i /><i />
            </span>
            {expanded && <span className={styles.islandDemoTime}>01:28 / 04:34</span>}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              key="demo-wing"
              className={styles.islandDemoWing}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className={styles.islandDemoWingInner}>
                <span className={styles.islandDemoChip}><Type size={11} /></span>
                <div className={styles.islandDemoTransport}>
                  <span className={styles.islandDemoChip}><SkipBack size={12} fill="currentColor" /></span>
                  <span className={cn(styles.islandDemoChip, styles.islandDemoPlay)}><Pause size={13} fill="currentColor" strokeWidth={0} /></span>
                  <span className={styles.islandDemoChip}><SkipForward size={12} fill="currentColor" /></span>
                </div>
                <span className={styles.islandDemoChip}><LockOpen size={11} /></span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <span className={styles.islandDemoRail} aria-hidden>
          <span className={styles.islandDemoRailFill} />
        </span>
      </motion.div>
      <span className={styles.islandDemoHint}>悬停胶囊体验弹性展开效果</span>
    </div>
  );
}

/** 设置 › 桌面歌词 */
export function DesktopLyricsSection() {
  const s = useSettings();
  const desktopColor = desktopLyricColor(s);
  const desktop = isDesktop();
  const isIsland = s.desktopStyle === 'island';
  const previewDesktopLyrics = () => {
    if (!window.coco?.lyrics) { toast.info('桌面歌词需要在桌面客户端中使用'); return; }
    window.coco.lyrics.setDesktop(true);
  };
  return (
    <Section id="desktop-lyrics" icon={<Mic2 size={17} strokeWidth={1.6} />} title="桌面歌词" description="悬浮在桌面上的歌词样式，修改后立即同步" onReset={() => settings.reset(keysOf('desktopStyle', 'desktopFontSize', 'desktopColor', 'desktopCustomColor', 'desktopShowTranslation', 'desktopSecondLine', 'desktopKaraoke', 'desktopStroke', 'desktopAlign', 'desktopFontWeight'))}>
      {isIsland ? (
        <IslandPreview
          from={desktopColor.from}
          to={desktopColor.to}
          weight={s.desktopFontWeight}
          fontSize={s.desktopFontSize}
          align={s.desktopAlign}
          karaoke={s.desktopKaraoke}
          secondLine={s.desktopSecondLine}
          showTranslation={s.desktopShowTranslation}
          reduceMotion={s.reduceMotion}
        />
      ) : (
        <div className={styles.lyricPreview} style={{ '--from': desktopColor.from, '--to': desktopColor.to, '--weight': s.desktopFontWeight, '--size': `${Math.min(s.desktopFontSize, 40)}px`, textAlign: s.desktopAlign } as CSSProperties} aria-hidden>
          <p className={cn(styles.lyricPreviewMain, !s.desktopStroke && styles.noStroke)}>
            <span className={styles.lyricPreviewBase}>难以忘记初次见你</span>
            <span className={styles.lyricPreviewFill} style={{ clipPath: `inset(0 ${s.desktopKaraoke ? 45 : 0}% 0 0)` }}>难以忘记初次见你</span>
          </p>
          {s.desktopSecondLine !== 'none' && <p className={cn(styles.lyricPreviewSub, !s.desktopStroke && styles.noStroke)}>{s.desktopSecondLine === 'translation' && s.desktopShowTranslation ? 'Hard to forget the first time I saw you' : '一双迷人的眼睛'}</p>}
        </div>
      )}
      <ChoiceExpander
        icon={<Sparkles size={16} strokeWidth={1.5} />}
        title="外观形态"
        description="灵动胶囊在桌面静置时保持纤细，悬停时平滑展开控制条"
        value={s.desktopStyle}
        onChange={setter('desktopStyle')}
        label="桌面歌词形态"
        options={[{ value: 'classic', label: '经典悬浮' }, { value: 'island', label: '灵动胶囊' }]}
      />
      <Row icon={<Palette size={16} strokeWidth={1.5} />} title="歌词颜色" description="已唱部分的颜色，最后一个色块可用调色板自定义">
        <ThemeColorControl
          label="歌词颜色"
          value={desktopColor.to}
          presets={LYRIC_PRESETS}
          onChange={hex => {
            const preset = (Object.keys(LYRIC_COLORS) as Array<keyof typeof LYRIC_COLORS>).find(id => LYRIC_COLORS[id].to.toLowerCase() === hex.toLowerCase());
            if (preset) settings.set('desktopColor', preset);
            else { settings.set('desktopCustomColor', hex.toLowerCase()); settings.set('desktopColor', 'custom'); }
          }}
        />
      </Row>
      <Row icon={<Type size={16} strokeWidth={1.5} />} title="字号" description="也可以在桌面歌词上用 − / + 调整">
        <Range value={s.desktopFontSize} min={20} max={64} step={2} onChange={setter('desktopFontSize')} label="桌面歌词字号" format={value => `${value}px`} />
      </Row>
      <ChoiceExpander icon={<Bold size={16} strokeWidth={1.5} />} title="字重" value={s.desktopFontWeight} onChange={setter('desktopFontWeight')} label="字重" options={[{ value: 500, label: '常规' }, { value: 700, label: '粗体' }, { value: 900, label: '特粗' }]} />
      <ChoiceExpander icon={<AlignCenter size={16} strokeWidth={1.5} />} title="对齐方式" value={s.desktopAlign} onChange={setter('desktopAlign')} label="桌面歌词对齐" options={[{ value: 'left', label: '左' }, { value: 'center', label: '居中' }, { value: 'right', label: '右' }]} />
      <ChoiceExpander icon={<Rows2 size={16} strokeWidth={1.5} />} title="第二行" description="当前歌词下方显示的内容" value={s.desktopSecondLine} onChange={setter('desktopSecondLine')} label="第二行" options={[{ value: 'translation', label: '翻译优先' }, { value: 'next', label: '下一句' }, { value: 'none', label: '不显示' }]} />
      <Row icon={<Languages size={16} strokeWidth={1.5} />} title="显示翻译">
        <Switch checked={s.desktopShowTranslation} onChange={setter('desktopShowTranslation')} label="桌面歌词显示翻译" />
      </Row>
      <Row icon={<Highlighter size={16} strokeWidth={1.5} />} title="逐字高亮" description="像卡拉 OK 一样随演唱进度填充颜色">
        <Switch checked={s.desktopKaraoke} onChange={setter('desktopKaraoke')} label="逐字高亮" />
      </Row>
      {!isIsland && (
        <Row icon={<PenLine size={16} strokeWidth={1.5} />} title="文字描边" description="浅色壁纸上更清晰">
          <Switch checked={s.desktopStroke} onChange={setter('desktopStroke')} label="文字描边" />
        </Row>
      )}
      <Row title="打开桌面歌词">
        <Button icon={<Mic2 size={15} strokeWidth={1.5} />} onClick={previewDesktopLyrics} disabled={!desktop}>{desktop ? '显示桌面歌词' : '需要桌面客户端'}</Button>
      </Row>
    </Section>
  );
}
