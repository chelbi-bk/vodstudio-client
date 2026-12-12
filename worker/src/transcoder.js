import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { spawn } from 'node:child_process';
import { syncVideoToCloud } from './cloudSync.js';
import fs from 'node:fs';
import path from 'node:path';
const { minioClient, uploadDirectory } = require('./minioClient');
const { updateVideoRecord } = require('./directus');

function runCommand(cmd, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-800)}`));
    });
    proc.on('error', reject);
  });
}

async function probeVideo(filePath) {
  const { stdout } = await runCommand('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const info = JSON.parse(stdout);
  const videoStream = (info.streams || []).find((s) => s.codec_type === 'video');
  const audioStream = (info.streams || []).find((s) => s.codec_type === 'audio');
  if (!videoStream) {
    throw new Error('Aucune piste vidéo détectée dans le fichier master.');
  }
  return {
    duration: parseFloat(info.format?.duration || 0),
    width: videoStream.width || 1280,
    height: videoStream.height || 720,
    codec: videoStream.codec_name || 'unknown',
    hasAudio: Boolean(audioStream),
  };
}

function selectAbrProfiles(sourceHeight) {
  const catalog = [
    { name: '1080p', height: 1080, bitrate: '4500k', maxrate: '5000k', bufsize: '9000k' },
    { name: '720p', height: 720, bitrate: '2400k', maxrate: '2800k', bufsize: '4800k' },
    { name: '480p', height: 480, bitrate: '1000k', maxrate: '1200k', bufsize: '2000k' },
  ];
  const filtered = catalog.filter((p) => p.height <= sourceHeight);
  if (filtered.length === 0) {
    return [{ name: `${sourceHeight}p`, height: sourceHeight, bitrate: '800k', maxrate: '1000k', bufsize: '1600k' }];
  }
  return filtered;
}

async function processTranscodeJob(job) {
  const { videoId, sourceKey } = job.data;
  const workDir = path.join('/tmp/vod-jobs', videoId);
  const encodedDir = path.join(workDir, 'encoded');
  const packagedDir = path.join(workDir, 'packaged');

  fs.mkdirSync(encodedDir, { recursive: true });
  fs.mkdirSync(packagedDir, { recursive: true });

  const localMaster = path.join(workDir, 'master' + (path.extname(sourceKey) || '.mp4'));

  try {
    console.log(`[Worker] Début traitement vidéo ${videoId} (${sourceKey})`);
    await updateVideoRecord(videoId, { status: 'processing', progress: 10 });

    // 1. Téléchargement du master depuis MinIO
    await minioClient.fGetObject('raw-ingest', sourceKey, localMaster);

    // 2. Analyse technique FFprobe
    const meta = await probeVideo(localMaster);
    const profiles = selectAbrProfiles(meta.height);
    console.log(`[Worker] Métadonnées ${videoId}: ${meta.width}x${meta.height}, ${meta.duration.toFixed(1)}s, audio=${meta.hasAudio}`);

    await updateVideoRecord(videoId, {
      duration: Math.round(meta.duration * 10) / 10,
      resolution: `${meta.width}x${meta.height}`,
      codec: meta.codec,
      progress: 20,
    });

    // 3. Génération de la miniature (thumbnail)
    const thumbPath = path.join(packagedDir, 'thumb.jpg');
    const seekSec = meta.duration > 4 ? Math.min(Math.floor(meta.duration * 0.15), 10) : 0;
    await runCommand('ffmpeg', [
      '-y',
      '-ss', String(seekSec),
      '-i', localMaster,
      '-vframes', '1',
      '-vf', 'scale=640:-2',
      '-q:v', '3',
      thumbPath,
    ]);

    // 4. Transcodage ABR (FFmpeg) avec GOP aligné sur 2 secondes (48 frames @ 24/25/30fps via force_key_frames)
    const ffmpegArgs = ['-y', '-fflags', '+genpts', '-avoid_negative_ts', 'make_zero', '-i', localMaster];
    const encodedTracks = [];

    for (const profile of profiles) {
      const outFile = path.join(encodedDir, `video_${profile.name}.mp4`);
      ffmpegArgs.push(
        '-map', '0:v:0',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-profile:v', 'main',
        '-vf', `scale=-2:${profile.height}`,
        '-b:v', profile.bitrate,
        '-maxrate', profile.maxrate,
        '-bufsize', profile.bufsize,
        '-g', '48',
        '-keyint_min', '48',
        '-sc_threshold', '0',
        '-an',
        outFile
      );
      encodedTracks.push({ ...profile, file: outFile });
    }

    let audioFile = null;
    if (meta.hasAudio) {
      audioFile = path.join(encodedDir, 'audio_main.mp4');
      ffmpegArgs.push(
        '-map', '0:a:0',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ac', '2',
        '-vn',
        audioFile
      );
    }

    console.log(`[Worker] Lancement FFmpeg ABR (${profiles.map((p) => p.name).join(', ')})...`);
    await new Promise((resolve, reject) => {
      const proc = spawn('ffmpeg', ['-progress', 'pipe:1', '-nostats', ...ffmpegArgs], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      let lastPush = 0;
      proc.stdout.on('data', (chunk) => {
        const match = chunk.toString().match(/out_time_us=(\d+)/);
        if (match && meta.duration > 0) {
          const sec = parseInt(match[1], 10) / 1000000;
          const pct = Math.min(64, Math.max(20, Math.round(20 + (sec / meta.duration) * 44)));
          if (Date.now() - lastPush > 4000) {
            lastPush = Date.now();
            updateVideoRecord(videoId, { progress: pct }).catch(() => {});
          }
        }
      });
      proc.stderr.on('data', (d) => (stderr += d.toString()));
      proc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-800)}`));
      });
      proc.on('error', reject);
    });
    await updateVideoRecord(videoId, { progress: 65 });

    // 5. Packaging CMAF (HLS + MPEG-DASH) via Shaka Packager
    const packagerArgs = [];
    for (const track of encodedTracks) {
      packagerArgs.push(
        `in=${track.file},stream=video,init_segment=${packagedDir}/${track.name}/init.mp4,segment_template=${packagedDir}/${track.name}/$Number$.m4s,playlist_name=${track.name}/playlist.m3u8`
      );
    }
    if (audioFile) {
      packagerArgs.push(
        `in=${audioFile},stream=audio,language=fr,init_segment=${packagedDir}/audio/init.mp4,segment_template=${packagedDir}/audio/$Number$.m4s,playlist_name=audio/playlist.m3u8,hls_group_id=audio,hls_name=Audio`
      );
    }
    packagerArgs.push(
      '--segment_duration', '4',
      '--mpd_output', path.join(packagedDir, 'manifest.mpd'),
      '--hls_master_playlist_output', path.join(packagedDir, 'master.m3u8')
    );

    console.log(`[Worker] Packaging HLS + DASH avec Shaka Packager...`);
    await runCommand('packager', packagerArgs);
    await updateVideoRecord(videoId, { progress: 85 });

    // 6. Publication vers MinIO (bucket vod-public)
    await uploadDirectory('vod-public', packagedDir, videoId);

    // 7. Mise à jour du catalogue Directus -> Publié
    await updateVideoRecord(videoId, {
      status: 'published',
      progress: 100,
      hls_url: `/vod/${videoId}/master.m3u8`,
      dash_url: `/vod/${videoId}/manifest.mpd`,
      thumbnail_url: `/vod/${videoId}/thumb.jpg`,
      renditions: profiles.map((p) => p.name),
      error_log: null,
    });

    console.log(`[Worker] Vidéo ${videoId} publiée avec succès !`);
    await syncVideoToCloud(videoId, outDir);
  } catch (err) {
    console.error(`[Worker] Erreur sur la vidéo ${videoId}:`, err.message);
    await updateVideoRecord(videoId, {
      status: 'error',
      error_log: err.message,
    }).catch(() => {});
    throw err;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export { processTranscodeJob };