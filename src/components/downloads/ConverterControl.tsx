'use client';

import { Button } from '@/components/ui';
import { downloads, useDownloads } from './download-store';

export const converterDescription = '首次转码需安装 FFmpeg 组件（约 35 MB），安装后可离线使用。保留原始格式无需安装。';

export function ConverterControl() {
  const { converter, jobs } = useDownloads();
  if (converter?.state === 'installing') {
    return <Button onClick={() => void downloads.converter('cancel-converter')}>取消安装 · {converter.percent}%</Button>;
  }
  if (converter?.state === 'ready') {
    const inUse = jobs.some(job => (job.status === 'queued' || job.status === 'downloading') && job.options?.format && job.options.format !== 'original');
    return <Button disabled={inUse} onClick={() => void downloads.converter('remove-converter')}>移除组件</Button>;
  }
  return <Button disabled={!converter} onClick={() => void downloads.converter('install-converter')}>安装组件</Button>;
}
