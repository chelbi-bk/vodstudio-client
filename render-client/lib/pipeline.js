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
      if (timedOut) reject(new Error(`TIMEOUT: ${path.basename(bin)} exceeded ${Math.round(timeoutMs / 1000)}s`));
      else if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(bin)} exit ${code}: ${stderr.slice(-600)}`));
    });
  });
}

function fmtSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function runFfmpegProgress(args, { durationSec, timeoutMs = 15 * 60 * 1000, onProgress }) {
  return new Promise((resolve, reject) => {
    const fullArgs = ['-y', '-nostdin', '-progress', 'pipe:1', '-nostats', ...args];
    const proc = spawn(FFMPEG_BIN, fullArgs, { windowsHide: true });
    let stderr = '';
    let buf = '';
    let curSpeed = '';
    let lastReport = 0;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill('SIGKILL'); } catch {}
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('speed=')) curSpeed = line.slice(6).trim();
        if (line.startsWith('out_time=')) {
          const m = line.slice(9).trim().match(/^(\d+):(\d+):(\d+(?:\.\d+)?)/);
          if (m && onProgress) {
            const elapsed = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
            const now = Date.now();
            if (now - lastReport >= 4000) {
              lastReport = now;
              const ratio = durationSec > 0 ? Math.min(1, elapsed / durationSec) : 0;
              onProgress({ elapsed, ratio, speed: curSpeed });
            }
          }
        }
      }
    });

    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    proc.on('error', (err) => { clearTimeout(timer); reject(err); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`TIMEOUT: ffmpeg exceeded ${Math.round(timeoutMs / 1000)}s`));
      else if (code === 0) resolve({ stderr });
      else reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(-600)}`));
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

  async function transcodeWithOptionalWatermark(input, outputArgs, watermarkFilter, baseFilter, opts) {
    try {
      await runFfmpegProgress(['-threads', '1', '-i', input, '-vf', watermarkFilter, ...outputArgs], opts);
      return true;
    } catch (err) {
      const msg = String(err?.message || '');
      // Ne jamais relancer un second encodage en cas de TIMEOUT
      if (!/drawtext|font|filter|No such/i.test(msg)) throw err;
      await runFfmpegProgress(['-threads', '1', '-i', input, '-vf', baseFilter, ...outputArgs], opts);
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
      await store.updateJob(jobId, {
        stage: 'STORING_MASTER',
        progress: 30,
        log_output: `Certifié: ${meta.width}x${meta.height}, ${meta.duration_sec}s, ${meta.codec}. Archivage du Master privé...`
      });

      const masterObjectKey = `${archiveId}/master${ext || '.mp4'}`;
      const masterKey = await storage.putPrivateMaster(masterObjectKey, tempFile, 'video/mp4');

      // 1. Vignette automatique à 15 %
      await store.updateJob(jobId, { stage: 'THUMBNAIL', progress: 42, log_output: 'Extraction de la vignette...' });
      const thumbLocal = path.join(workDir, 'thumb.jpg');
      const seekSec = Math.max(0.5, Math.min(meta.duration_sec * 0.15, meta.duration_sec - 0.5));
      await runCmd(FFMPEG_BIN, ['-y', '-threads', '1', '-ss', String(seekSec.toFixed(2)), '-i', tempFile, '-frames:v', '1', '-vf', "scale='trunc(min(640,iw)/2)*2':-2", '-q:v', '4', thumbLocal], 60 * 1000);
      const thumbUrl = await storage.putPublicFile(`${archiveId}/thumb.jpg`, thumbLocal, 'image/jpeg');
      try { fs.rmSync(thumbLocal, { force: true }); } catch {}

      // 2. Extrait physique strict de 30s (ultra-léger, zéro lookahead)
      await store.updateJob(jobId, { stage: 'PREVIEW_30S', progress: 50, log_output: 'Découpe physique extrait 30s...' });
      const previewLocal = path.join(workDir, 'preview_30s.mp4');
      const previewDur = Math.min(30, meta.duration_sec);
      const previewScale = "scale='trunc(min(640,iw)/2)*2':-2";
      const wmPreview = `${previewScale},drawtext=text='ARCHIVES TV TUNISIENNE 1966 - EXTRAIT':x=14:y=14:fontsize=16:fontcolor=white@0.65:box=1:boxcolor=black@0.35:boxborderw=4`;
      await transcodeWithOptionalWatermark(
        tempFile,
        [
          '-t', String(previewDur),
          '-r', '24',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '27',
          '-threads', '1', '-x264-params', 'rc-lookahead=0:sync-lookahead=0:bframes=0:refs=1:threads=1',
          '-c:a', 'aac', '-ac', '1', '-b:a', '64k',
          '-movflags', '+faststart', '-max_muxing_queue_size', '1024',
          previewLocal
        ],
        wmPreview,
        previewScale,
        {
          durationSec: previewDur,
          timeoutMs: 5 * 60 * 1000,
          onProgress: ({ elapsed, ratio, speed }) => {
            const pct = Math.min(64, 50 + Math.round(ratio * 14));
            store.updateJob(jobId, { progress: pct, log_output: `Extrait 30s : ${fmtSec(elapsed)} / ${fmtSec(previewDur)} (${speed || '...'})` }).catch(() => {});
          }
        }
      );
      const previewUrl = await storage.putPublicFile(`${archiveId}/preview_30s.mp4`, previewLocal, 'video/mp4');
      try { fs.rmSync(previewLocal, { force: true }); } catch {}

      // 3. Proxy HLS browse (480p @ 15fps, zéro lookahead, progression temps réel)
      await store.updateJob(jobId, { stage: 'PROXY_HLS', progress: 65, log_output: 'Transcodage proxy HLS (480p / 15fps)...' });
      const hlsDir = path.join(workDir, 'hls');
      fs.mkdirSync(hlsDir, { recursive: true });
      const playlistLocal = path.join(hlsDir, 'proxy.m3u8');
      const segPattern = path.join(hlsDir, 'seg_%03d.ts');
      const proxyScale = "scale='trunc(min(480,iw)/2)*2':-2";
      const wmProxy = `${proxyScale},drawtext=text='ARCHIVES TV TUNISIENNE 1966 - %{pts\\:hms}':x=(w-text_w)/2:y=h-th-14:fontsize=15:fontcolor=white@0.75:box=1:boxcolor=black@0.45:boxborderw=5`;
      await transcodeWithOptionalWatermark(
        tempFile,
        [
          '-r', '15',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '30',
          '-threads', '1', '-x264-params', 'rc-lookahead=0:sync-lookahead=0:bframes=0:refs=1:threads=1',
          '-c:a', 'aac', '-ac', '1', '-b:a', '48k',
          '-max_muxing_queue_size', '1024',
          '-hls_time', '10', '-hls_playlist_type', 'vod',
          '-hls_segment_filename', segPattern,
          playlistLocal
        ],
        wmProxy,
        proxyScale,
        {
          durationSec: meta.duration_sec,
          timeoutMs: 15 * 60 * 1000,
          onProgress: ({ elapsed, ratio, speed }) => {
            const pct = Math.min(86, 65 + Math.round(ratio * 21));
            store.updateJob(jobId, { progress: pct, log_output: `Proxy HLS : ${fmtSec(elapsed)} / ${fmtSec(meta.duration_sec)} (${speed || '...'})` }).catch(() => {});
          }
        }
      );

      // Upload progressif des segments TS + playlist m3u8
      const hlsFiles = fs.readdirSync(hlsDir).sort();
      let proxyHlsUrl = '';
      for (let i = 0; i < hlsFiles.length; i++) {
        const f = hlsFiles[i];
        const localP = path.join(hlsDir, f);
        const ct = f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
        if (i === 0 || i % 3 === 0 || i === hlsFiles.length - 1) {
          const pct = Math.min(98, 87 + Math.round(((i + 1) / hlsFiles.length) * 11));
          await store.updateJob(jobId, { progress: pct, log_output: `Envoi proxy HLS (${i + 1}/${hlsFiles.length}) : ${f}` });
        }
        const url = await storage.putPublicFile(`${archiveId}/hls/${f}`, localP, ct);
        if (f === 'proxy.m3u8') proxyHlsUrl = url;
        try { fs.rmSync(localP, { force: true }); } catch {}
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