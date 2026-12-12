const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { Queue, Worker } = require('bullmq');
const IORedis = require('ioredis');

const { minioClient, ensureBuckets } = require('./minioClient');
const {
  bootstrapDirectus,
  createVideoRecord,
  listVideos,
  deleteVideoRecord,
} = require('./directus');
const { processTranscodeJob } = require('./transcoder');

const PORT = parseInt(process.env.PORT || '3001', 10);
const REDIS_HOST = process.env.REDIS_HOST || 'redis';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379', 10);
const CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '1', 10);

const connection = new IORedis({
  host: REDIS_HOST,
  port: REDIS_PORT,
  maxRetriesPerRequest: null,
});

const transcodeQueue = new Queue('vod-transcode', { connection });

fs.mkdirSync('/tmp/vod-jobs/uploads', { recursive: true });
const upload = multer({
  dest: '/tmp/vod-jobs/uploads',
  limits: { fileSize: 10 * 1024 * 1024 * 1024 }, // 10 Go max
});

const app = express();
app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'vod-ingest-worker' });
});

// Liste du catalogue (proxy lÃƒÂ©ger vers Directus)
app.get('/videos', async (_req, res) => {
  try {
    const videos = await listVideos();
    res.json({ data: videos });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Suppression d'une vidÃƒÂ©o
app.delete('/videos/:id', async (req, res) => {
  try {
    await deleteVideoRecord(req.params.id);
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Ingest : rÃƒÂ©ception du fichier master -> MinIO -> Directus -> file BullMQ
app.post('/upload', upload.single('video'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Aucun fichier vidÃƒÂ©o fourni (champ "video").' });
  }

  const videoId = uuidv4();
  const ext = path.extname(req.file.originalname) || '.mp4';
  const sourceKey = `${videoId}/master${ext}`;
  const title = (req.body.title || path.basename(req.file.originalname, ext)).trim();
  const category = (req.body.category || 'Documentaire').trim();
  const description = (req.body.description || '').trim();

  try {
    // 1. DÃƒÂ©pÃƒÂ´t du master dans MinIO (bucket raw-ingest)
    await minioClient.fPutObject('raw-ingest', sourceKey, req.file.path, {
      'Content-Type': req.file.mimetype || 'video/mp4',
    });

    // 2. CrÃƒÂ©ation de la fiche MAM/CMS dans Directus
    const record = await createVideoRecord({
      id: videoId,
      title,
      category,
      description,
      status: 'processing',
      progress: 5,
      source_key: sourceKey,
    });

    // 3. Mise en file d'attente pour FFmpeg + Shaka Packager
    await transcodeQueue.add('transcode', { videoId, sourceKey });

    res.status(202).json({
      message: 'VidÃƒÂ©o reÃƒÂ§ue et mise en file de transcodage.',
      data: record,
    });
  } catch (err) {
    console.error('[Ingest] Erreur upload:', err);
    res.status(500).json({ error: err.message });
  } finally {
    fs.rmSync(req.file.path, { force: true });
  }
});

async function start() {
  await ensureBuckets();
  await bootstrapDirectus();

  const worker = new Worker('vod-transcode', processTranscodeJob, {
    connection,
    concurrency: CONCURRENCY,
  });

  worker.on('failed', (job, err) => {
    console.error(`[BullMQ] Job ${job?.id} ÃƒÂ©chouÃƒÂ©:`, err.message);
  });

  app.listen(PORT, () => {
    console.log(`[API & Worker] PrÃƒÂªt sur le port ${PORT} (concurrence=${CONCURRENCY})`);
  });
}

start().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
