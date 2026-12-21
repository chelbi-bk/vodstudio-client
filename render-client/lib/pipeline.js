import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const FFMPEG_BIN = process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_PATH || ffprobeStatic?.path || 'ffprobe';

function runCmd(bin, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(bin)} exit ${code}: ${stderr.slice(-600)}`));
    });
  });
}

function parseFps(rateStr) {
  if (!rateStr || !rateStr.includes('/')) return rateStr || '';
  const [n, d] = rateStr.split('/').map(Number);
  if (!d) return '';
  return String(Math.round((n / d) * 100) / 100);
}

function gcd(a, b) {
  return b ? gcd(b, a % b) : a;
}

export function createPipeline({ store, storage, tmpDir }) {
  fs.mkdirSync(tmpDir, { recursive: true });
  const queue = [];
  let running = false;

  async function probeVideo(filePath) {
    const { stdout } = await runCmd(FFPROBE_BIN, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath
    ]);
    const info = JSON.parse(stdout || '{}');
    const vStream = (info.streams || []).find((s) => s.codec_type === 'video');
    if (!vStream) throw new Error('Aucun flux vidéo détecté dans le fichier.');
    const duration = Number(info.format?.duration || vStream.duration || 0);
    if (!Number.isFinite(duration) || duration <= 0.5) {
      throw new Error('Durée vidéo invalide ou fichier corrompu.');
    }
    const width = Number(vStream.width || 0);
    const height = Number(vStream.height || 0);
    let aspect = vStream.display_aspect_ratio && vStream.display_aspect_ratio !== '0:1' ? vStream.display_aspect_ratio : '';
    if (!aspect && width && height) {
      const g = gcd(width, height);
      aspect = `${width / g}:${height / g}`;
    }
    return {
      duration_sec: Math.round(duration * 100) / 100,
      width,
      height,
      aspect_ratio: aspect,
      fps: parseFps(vStream.avg_frame_rate || vStream.r_frame_rate),
      codec: vStream.codec_name || 'unknown'
    };
  }

  async function transcodeWithOptionalWatermark(input, outputArgs, watermarkFilter, baseFilter) {
    try {
      await runCmd(FFMPEG_BIN, ['-y', '-i', input, '-vf', watermarkFilter, ...outputArgs]);
      return true;
    } catch {
      await runCmd(FFMPEG_BIN, ['-y', '-i', input, '-vf', baseFilter, ...outputArgs]);
      return false;
    }
  }

  async function processTask(task) {
    const { jobId, archiveId, tempFile, ext } = task;
    const workDir = path.join(tmpDir, archiveId);
    fs.mkdirSync(workDir, { recursive: true });

    try {
      await store.updateArchive(archiveId, { status: 'PROCESSING' }, 'pipeline');
      await store.updateJob(jobId, { stage: 'PROBING', progress: 15, log_output: 'Analyse FFprobe en cours...' });

      const meta = await probeVideo(tempFile);
      await store.updateArchive(archiveId, meta, 'pipeline');
      await store.updateJob(jobId, { stage: 'STORING_MASTER', progress: 30, log_output: `Certifié: ${meta.width}x${meta.height}, ${meta.duration_sec}s, ${meta.codec}. Archivage du Master privé...` });

      const masterObjectKey = `${archiveId}/master${ext || '.mp4'}`;
      const masterKey = await storage.putPrivateMaster(masterObjectKey, tempFile, 'video/mp4');

      // 1. Vignette automatique à 15 %
      await store.updateJob(jobId, { stage: 'THUMBNAIL', progress: 45, log_output: 'Extraction de la vignette...' });
      const thumbLocal = path.join(workDir, 'thumb.jpg');
      const seekSec = Math.max(0.5, Math.min(meta.duration_sec * 0.15, meta.duration_sec - 0.5));
      await runCmd(FFMPEG_BIN, ['-y', '-ss', String(seekSec.toFixed(2)), '-i', tempFile, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '3', thumbLocal]);
      const thumbUrl = await storage.putPublicFile(`${archiveId}/thumb.jpg`, thumbLocal, 'image/jpeg');

      // 2. Extrait physique strict de 30s (non contournable)
      await store.updateJob(jobId, { stage: 'PREVIEW_30S', progress: 65, log_output: 'Découpe physique extrait 30s...' });
      const previewLocal = path.join(workDir, 'preview_30s.mp4');
      const previewDur = Math.min(30, meta.duration_sec);
      const baseScale = "scale='min(1280,iw)':-2";
      const wmPreview = `${baseScale},drawtext=text='ARCHIVES TV TUNISIENNE 1966 - EXTRAIT':x=20:y=20:fontsize=20:fontcolor=white@0.65:box=1:boxcolor=black@0.35:boxborderw=6`;
      await transcodeWithOptionalWatermark(
        tempFile,
        ['-t', String(previewDur), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', previewLocal],
        wmPreview,
        baseScale
      );
      const previewUrl = await storage.putPublicFile(`${archiveId}/preview_30s.mp4`, previewLocal, 'video/mp4');

      // 3. Proxy HLS complet watermarké + timecode brûlé (pour repérage IN/OUT des clients vérifiés)
      await store.updateJob(jobId, { stage: 'PROXY_HLS', progress: 85, log_output: 'Transcodage proxy HLS complet (tatouage + timecode)...' });
      const hlsDir = path.join(workDir, 'hls');
      fs.mkdirSync(hlsDir, { recursive: true });
      const playlistLocal = path.join(hlsDir, 'proxy.m3u8');
      const segPattern = path.join(hlsDir, 'seg_%03d.ts');
      const wmProxy = `${baseScale},drawtext=text='ARCHIVES TV TUNISIENNE 1966 - %{pts\\:hms}':x=(w-text_w)/2:y=h-th-24:fontsize=22:fontcolor=white@0.75:box=1:boxcolor=black@0.45:boxborderw=8`;
      await transcodeWithOptionalWatermark(
        tempFile,
        ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-c:a', 'aac', '-b:a', '96k', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_filename', segPattern, playlistLocal],
        wmProxy,
        baseScale
      );

      // Upload tous les segments TS + la playlist m3u8
      const hlsFiles = fs.readdirSync(hlsDir);
      let proxyHlsUrl = '';
      for (const f of hlsFiles) {
        const localP = path.join(hlsDir, f);
        const ct = f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
        const url = await storage.putPublicFile(`${archiveId}/hls/${f}`, localP, ct);
        if (f === 'proxy.m3u8') proxyHlsUrl = url;
      }

      await store.updateArchive(archiveId, {
        master_key: masterKey,
        thumbnail_url: thumbUrl,
        preview_30s_url: previewUrl,
        proxy_hls_url: proxyHlsUrl,
        status: 'QC_PENDING'
      }, 'pipeline', 'ARCHIVE_QC_READY');

      await store.updateJob(jobId, { stage: 'DONE', progress: 100, log_output: 'Master isolé, extrait 30s et proxy HLS prêts pour contrôle qualité (QC).' });
    } catch (err) {
      const msg = err?.message || 'Erreur inconnue pipeline FFmpeg';
      await store.updateArchive(archiveId, { status: 'FAILED' }, 'pipeline', 'ARCHIVE_PIPELINE_FAILED');
      await store.updateJob(jobId, { stage: 'FAILED', progress: 100, error_msg: msg, log_output: msg });
    } finally {
      try { fs.rmSync(tempFile, { force: true }); } catch {}
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }

  async function drain() {
    if (running) return;
    running = true;
    while (queue.length > 0) {
      const task = queue.shift();
      await processTask(task);
    }
    running = false;
  }

  function enqueue(task) {
    queue.push(task);
    drain();
  }

  return {
    ffmpegBin: FFMPEG_BIN,
    ffprobeBin: FFPROBE_BIN,
    enqueue
  };
}