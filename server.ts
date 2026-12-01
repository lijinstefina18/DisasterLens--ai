import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { sendJsonError } from './server/apiUtils.ts';
import {
  handleAssess,
  handleExportMission,
  handleGetEvaluation,
  handleGetMission,
  handleGlobalEvents,
  handleHealth,
  handleListMissions,
  handlePatchAlertApproval,
  handlePatchDetection,
  handlePatchPriorityZones,
  handleReplanMission,
  handleRunEvaluation,
} from './server/handlers.ts';
import { OUTPUTS_DIR, PUBLIC_DIR, UPLOAD_DIR } from './server/runtimePaths.ts';

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4.4mb' }));

  // Serve generated outputs, uploads, and demo static media in local/Node mode
  app.use('/outputs', express.static(OUTPUTS_DIR));
  app.use('/uploads', express.static(UPLOAD_DIR));
  app.use('/demo', express.static(path.join(PUBLIC_DIR, 'demo')));

  app.get('/api/health', (req, res) => handleHealth(req, res));
  app.get('/api/missions', (req, res) => handleListMissions(req, res));
  app.get('/api/missions/:id', (req, res) => handleGetMission(req, res));

  // Keep raw multipart stream untouched so shared busboy parser handles /api/assess identically to Vercel
  app.post('/api/assess', async (req, res) => {
    await handleAssess(req, res);
  });

  app.patch('/api/missions/:id/detections/:detId', async (req, res) => {
    await handlePatchDetection(req, res);
  });

  app.post('/api/missions/:id/replan', async (req, res) => {
    await handleReplanMission(req, res);
  });

  app.patch('/api/missions/:id/priority-zones', async (req, res) => {
    await handlePatchPriorityZones(req, res);
  });

  app.patch('/api/missions/:id/alert-approval', async (req, res) => {
    await handlePatchAlertApproval(req, res);
  });

  app.get('/api/missions/:id/export/:format', (req, res) => {
    handleExportMission(req, res);
  });

  app.get('/api/evaluation', async (req, res) => {
    await handleGetEvaluation(req, res);
  });

  app.post('/api/evaluation/run', async (req, res) => {
    await handleRunEvaluation(req, res);
  });

  app.get('/api/global-events', async (req, res) => {
    await handleGlobalEvents(req, res);
  });

  // Catch any unmatched /api route and return JSON 404
  app.all('/api/*', (_req, res) => {
    sendJsonError(res, 404, 'API endpoint not found');
  });

  // Global JSON error handler for malformed JSON or middleware failures on /api/*
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 400;
      sendJsonError(res, status, msg);
      return;
    }
    next(err);
  });

  // Mount Vite middlewares in dev, or serve production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DisasterLens AI server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
