import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT = path.join(__dirname, 'output');
const QA_DIR = path.join(OUT, 'qa_frames');
fs.mkdirSync(QA_DIR, { recursive: true });

const FFMPEG = ffmpegStatic;
const FFPROBE = ffprobeStatic.path;

function probe(file) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find(s => s.codec_type === 'video');
  const a = j.streams.find(s => s.codec_type === 'audio');
  return {
    file: path.basename(file),
    sizeMB: Number((Number(j.format.size) / 1048576).toFixed(2)),
    durationSec: Number(Number(j.format.duration).toFixed(2)),
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps: v.r_frame_rate, pixFmt: v.pix_fmt } : null,
    audio: a ? { codec: a.codec_name, sampleRate: a.sample_rate, channels: a.channels, bitRate: a.bit_rate } : null
  };
}

function volumedetect(file) {
  const r = spawnSync(FFMPEG, ['-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const txt = r.stderr || '';
  const mean = txt.match(/mean_volume:\s*([-\d.]+)\s*dB/);
  const max = txt.match(/max_volume:\s*([-\d.]+)\s*dB/);
  return {
    mean_volume_dB: mean ? Number(mean[1]) : null,
    max_volume_dB: max ? Number(max[1]) : null
  };
}

function extractFrames(file, prefix, durSec) {
  const pcts = [15, 45, 75, 95];
  const outFiles = [];
  for (const p of pcts) {
    const t = Math.max(0.1, (durSec * p) / 100);
    const outPng = path.join(QA_DIR, `${prefix}_${p}pct.png`);
    const r = spawnSync(FFMPEG, ['-y', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', outPng], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    outFiles.push({ pct: p, sec: Number(t.toFixed(2)), path: outPng });
  }
  return outFiles;
}

const bili = path.join(OUT, 'ep01_bilibili_1080p60.mp4');
const douyin = path.join(OUT, 'ep01_douyin_vertical.mp4');

const pBili = probe(bili);
const pDouyin = probe(douyin);
const vBili = volumedetect(bili);
const vDouyin = volumedetect(douyin);
const fBili = extractFrames(bili, 'bili', pBili.durationSec);
const fDouyin = extractFrames(douyin, 'douyin', pDouyin.durationSec);

console.log(JSON.stringify({
  bilibili: { ...pBili, volume: vBili, keyframes: fBili },
  douyin: { ...pDouyin, volume: vDouyin, keyframes: fDouyin }
}, null, 2));
