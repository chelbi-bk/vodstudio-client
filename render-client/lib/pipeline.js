import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const FFMPEG_BIN = process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_PATH || ffprobeStatic?.path || 'ffprobe';

function runCmd(bin, args, timeoutMs = 5 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill('SIGKILL'); } catch {}
    }, timeoutMs);

    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    proc.on('error', (err) => { clearTimeout(timer); reject(err); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`${path.basename(bin)} timeout après ${Math.round(timeoutMs / 1000)}s`));
      else if (code === 0) resolve({ stdout, stderr });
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
    ], 60 * 1000);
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
      await runCmd(FFMPEG_BIN, ['-y', '-threads', '1', '-i', input, '-vf', watermarkFilter, ...outputArgs]);
      return true;
    } catch {
      await runCmd(FFMPEG_BIN, ['-y', '-threads', '1', '-i', input, '-vf', baseFilter, ...outputArgs]);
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
      await runCmd(FFMPEG_BIN, ['-y', '-threads', '1', '-ss', String(seekSec.toFixed(2)), '-i', tempFile, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', thumbLocal], 60 * 1000);
      const thumbUrl = await storage.putPublicFile(`${archiveId}/thumb.jpg`, thumbLocal, 'image/jpeg');

      // 2. Extrait physique strict de 30s (basse mémoire)
      await store.updateJob(jobId, { stage: 'PREVIEW_30S', progress: 60, log_output: 'Découpe physique extrait 30s...' });
      const previewLocal = path.join(workDir, 'preview_30s.mp4');
      const previewDur = Math.min(30, meta.duration_sec);
      const previewScale = "scale='min(854,iw)':-2";
      const wmPreview = `${previewScale},drawtext=text='ARCHIVES TV TUNISIENNE 1966 - EXTRAIT':x=16:y=16:fontsize=18:fontcolor=white@0.65:box=1:boxcolor=black@0.35:boxborderw=5`;
      await transcodeWithOptionalWatermark(
        tempFile,
        ['-t', String(previewDur), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-threads', '1', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-max_muxing_queue_size', '1024', previewLocal],
        wmPreview,
        previewScale
      );
      const previewUrl = await storage.putPublicFile(`${archiveId}/preview_30s.mp4`, previewLocal, 'video/mp4');

      // 3. Proxy HLS complet léger (640px, 1 thread, ultrafast, segments 10s)
      await store.updateJob(jobId, { stage: 'PROXY_HLS', progress: 75, log_output: 'Transcodage proxy HLS (mode basse mémoire 640p)...' });
      const hlsDir = path.join(workDir, 'hls');
      fs.mkdirSync(hlsDir, { recursive: true });
      const playlistLocal = path.join(hlsDir, 'proxy.m3u8');
      const segPattern = path.join(hlsDir, 'seg_%03d.ts');
      const proxyScale = "scale='min(640,iw)':-2";
      const wmProxy = `${proxyScale},drawtext=text='ARCHIVES TV TUNISIENNE 1966 - %{pts\\:hms}':x=(w-text_w)/2:y=h-th-18:fontsize=18:fontcolor=white@0.75:box=1:boxcolor=black@0.45:boxborderw=6`;
      await transcodeWithOptionalWatermark(
        tempFile,
        ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-threads', '1', '-c:a', 'aac', '-b:a', '64k', '-max_muxing_queue_size', '1024', '-hls_time', '10', '-hls_playlist_type', 'vod', '-hls_segment_filename', segPattern, playlistLocal],
        wmProxy,
        proxyScale
      );

      // Upload progressif des segments TS + playlist m3u8
      const hlsFiles = fs.readdirSync(hlsDir).sort();
      let proxyHlsUrl = '';
      for (let i = 0; i < hlsFiles.length; i++) {
        const f = hlsFiles[i];
        const localP = path.join(hlsDir, f);
        const ct = f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
        if (i === 0 || i % 3 === 0 || i === hlsFiles.length - 1) {
          const pct = Math.min(98, 85 + Math.round(((i + 1) / hlsFiles.length) * 13));
          await store.updateJob(jobId, { progress: pct, log_output: `Envoi proxy HLS (${i + 1}/${hlsFiles.length}) : ${f}` });
        }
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