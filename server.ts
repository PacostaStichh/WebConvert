import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ZipArchive } from "archiver";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import {
  ConversionError,
  convertFile,
  detectFfmpeg,
  type CancelToken,
} from "./server/converter.ts";
import { detectCategory, getCompatibleFormats } from "./src/shared/formats.ts";

interface StoredFile {
  fileId: string;
  originalName: string;
  inputPath: string;
  sizeBytes: number;
  category: string;
  compatibleFormats: string[];
  outputPath?: string;
  outputName?: string;
  createdAt: number;
}

interface JobItemResult {
  fileId: string;
  status: "In attesa" | "In corso" | "Completato" | "Errore" | "Annullato";
  outputName?: string;
  errorMessage?: string;
}

interface BatchJob {
  jobId: string;
  items: Array<{ fileId: string; targetFormat: string }>;
  results: Map<string, JobItemResult>;
  progress: number;
  statusMessage: string;
  done: boolean;
  cancelToken: CancelToken;
  listeners: Set<Response>;
}

interface PendingUpload {
  uploadId: string;
  originalName: string;
  tempPath: string;
  expectedSize: number;
  receivedBytes: number;
  createdAt: number;
}

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Math.max(Number(process.env.MAX_UPLOAD_MB) || 250, 250);
const WORK_DIR = path.join(os.tmpdir(), "omniconvert-web");
const UPLOAD_DIR = path.join(WORK_DIR, "uploads");
const OUTPUT_DIR = path.join(WORK_DIR, "outputs");

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const ffmpegInfo = detectFfmpeg();
const storedFiles = new Map<string, StoredFile>();
const pendingUploads = new Map<string, PendingUpload>();
const batchJobs = new Map<string, BatchJob>();

// Periodic cleanup of stale temporary files (> 2 hours)
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [fileId, file] of storedFiles.entries()) {
    if (file.createdAt < cutoff) {
      fsp.unlink(file.inputPath).catch(() => {});
      if (file.outputPath) fsp.unlink(file.outputPath).catch(() => {});
      storedFiles.delete(fileId);
    }
  }
}, 15 * 60 * 1000).unref();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const safeName = path.basename(file.originalname).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
      cb(null, `${crypto.randomUUID()}_${safeName}`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_MB * 1024 * 1024,
  },
});

function emitJobEvent(job: BatchJob, payload: Record<string, unknown>) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of job.listeners) {
    try {
      res.write(line);
    } catch {
      job.listeners.delete(res);
    }
  }
}

async function runBatchJob(job: BatchJob) {
  const total = job.items.length;
  let completedOk = 0;

  for (let idx = 0; idx < total; idx++) {
    const reqItem = job.items[idx];
    const stored = storedFiles.get(reqItem.fileId);

    if (job.cancelToken.cancelled) {
      const cancelledRes: JobItemResult = {
        fileId: reqItem.fileId,
        status: "Annullato",
      };
      job.results.set(reqItem.fileId, cancelledRes);
      emitJobEvent(job, { type: "item_update", item: cancelledRes });
      continue;
    }

    if (!stored) {
      const errRes: JobItemResult = {
        fileId: reqItem.fileId,
        status: "Errore",
        errorMessage: "File scaduto o non trovato sul server.",
      };
      job.results.set(reqItem.fileId, errRes);
      emitJobEvent(job, { type: "item_update", item: errRes });
      continue;
    }

    const activeRes: JobItemResult = {
      fileId: reqItem.fileId,
      status: "In corso",
    };
    job.results.set(reqItem.fileId, activeRes);
    job.statusMessage = `[${idx + 1}/${total}] Conversione di ${stored.originalName}...`;
    emitJobEvent(job, {
      type: "item_update",
      item: activeRes,
      progress: job.progress,
      statusMessage: job.statusMessage,
    });

    try {
      // Remove any prior converted file for this item before re-converting
      if (stored.outputPath && fs.existsSync(stored.outputPath)) {
        await fsp.unlink(stored.outputPath).catch(() => {});
      }

      const { outputPath, outputName } = await convertFile(
        stored.inputPath,
        stored.originalName,
        reqItem.targetFormat,
        OUTPUT_DIR,
        ffmpegInfo.path,
        job.cancelToken,
        (subRatio, msg) => {
          const overall = Math.min(1, Math.max(0, (idx + subRatio) / total));
          job.progress = overall;
          job.statusMessage = `[${idx + 1}/${total}] ${msg}`;
          emitJobEvent(job, {
            type: "progress",
            progress: overall,
            statusMessage: job.statusMessage,
          });
        }
      );

      stored.outputPath = outputPath;
      stored.outputName = outputName;
      completedOk += 1;

      const doneRes: JobItemResult = {
        fileId: reqItem.fileId,
        status: "Completato",
        outputName,
      };
      job.results.set(reqItem.fileId, doneRes);
      emitJobEvent(job, {
        type: "item_update",
        item: doneRes,
        log: `OK -> ${outputName}`,
      });
    } catch (err) {
      const msg =
        err instanceof ConversionError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err);

      const status = job.cancelToken.cancelled ? "Annullato" : "Errore";
      const failRes: JobItemResult = {
        fileId: reqItem.fileId,
        status,
        errorMessage: msg,
      };
      job.results.set(reqItem.fileId, failRes);
      emitJobEvent(job, {
        type: "item_update",
        item: failRes,
        log: `${status === "Annullato" ? "ANNULLATO" : "ERRORE"} (${stored.originalName}): ${msg}`,
      });
    }

    job.progress = (idx + 1) / total;
    emitJobEvent(job, {
      type: "progress",
      progress: job.progress,
      statusMessage: job.statusMessage,
    });
  }

  job.done = true;
  job.statusMessage = job.cancelToken.cancelled
    ? `Conversione interrotta (${completedOk}/${total} completati)`
    : `Completati ${completedOk}/${total} file`;

  emitJobEvent(job, {
    type: "done",
    completedOk,
    total,
    progress: job.progress,
    statusMessage: job.statusMessage,
  });

  for (const res of job.listeners) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  job.listeners.clear();
}

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use("/assets", express.static(path.resolve("assets")));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      ffmpegAvailable: Boolean(ffmpegInfo.path),
      ffmpegStatus: ffmpegInfo.status,
      maxUploadMb: MAX_UPLOAD_MB,
    });
  });

  app.post("/api/upload/init", async (req: Request, res: Response) => {
    const rawName = typeof req.body?.fileName === "string" ? req.body.fileName : "file";
    const sizeBytes = Number(req.body?.sizeBytes) || 0;
    if (sizeBytes > MAX_UPLOAD_MB * 1024 * 1024) {
      res.status(413).json({
        error: `Il file supera il limite massimo consentito di ${MAX_UPLOAD_MB} MB.`,
      });
      return;
    }

    const safeName = path.basename(rawName).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "file";
    const uploadId = crypto.randomUUID();
    const tempPath = path.join(UPLOAD_DIR, `${uploadId}_${safeName}`);
    await fsp.writeFile(tempPath, Buffer.alloc(0));

    pendingUploads.set(uploadId, {
      uploadId,
      originalName: path.basename(rawName) || safeName,
      tempPath,
      expectedSize: sizeBytes,
      receivedBytes: 0,
      createdAt: Date.now(),
    });

    res.json({ uploadId });
  });

  app.post(
    "/api/upload/chunk/:uploadId",
    express.raw({ type: "application/octet-stream", limit: "10mb" }),
    async (req: Request, res: Response) => {
      const pending = pendingUploads.get(String(req.params.uploadId));
      if (!pending) {
        res.status(404).json({ error: "Sessione di caricamento non trovata." });
        return;
      }

      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (pending.receivedBytes + chunk.length > MAX_UPLOAD_MB * 1024 * 1024) {
        pendingUploads.delete(pending.uploadId);
        await fsp.unlink(pending.tempPath).catch(() => {});
        res.status(413).json({
          error: `Il file supera il limite massimo consentito di ${MAX_UPLOAD_MB} MB.`,
        });
        return;
      }

      if (chunk.length > 0) {
        await fsp.appendFile(pending.tempPath, chunk);
        pending.receivedBytes += chunk.length;
      }

      res.json({ ok: true, receivedBytes: pending.receivedBytes });
    }
  );

  app.post("/api/upload/complete/:uploadId", async (req: Request, res: Response) => {
    const uploadId = String(req.params.uploadId);
    const pending = pendingUploads.get(uploadId);
    if (!pending) {
      res.status(404).json({ error: "Sessione di caricamento non trovata." });
      return;
    }
    pendingUploads.delete(uploadId);

    const stat = await fsp.stat(pending.tempPath);
    const category = detectCategory(pending.originalName);
    const compatibleFormats = getCompatibleFormats(pending.originalName);
    const fileId = crypto.randomUUID();

    storedFiles.set(fileId, {
      fileId,
      originalName: pending.originalName,
      inputPath: pending.tempPath,
      sizeBytes: stat.size,
      category,
      compatibleFormats,
      createdAt: Date.now(),
    });

    res.json({
      file: {
        fileId,
        fileName: pending.originalName,
        sizeBytes: stat.size,
        category,
        compatibleFormats,
        targetFormat: compatibleFormats[0] ?? "",
        status: compatibleFormats.length > 0 ? "In attesa" : "Non supportato",
      },
    });
  });

  app.post("/api/upload", upload.array("files", 50), (req: Request, res: Response) => {
    const uploaded = (req.files as Express.Multer.File[]) ?? [];
    const results = uploaded.map((file) => {
      const originalName = Buffer.from(file.originalname, "latin1").toString("utf8");
      const category = detectCategory(originalName);
      const compatibleFormats = getCompatibleFormats(originalName);
      const fileId = crypto.randomUUID();

      storedFiles.set(fileId, {
        fileId,
        originalName,
        inputPath: file.path,
        sizeBytes: file.size,
        category,
        compatibleFormats,
        createdAt: Date.now(),
      });

      return {
        fileId,
        fileName: originalName,
        sizeBytes: file.size,
        category,
        compatibleFormats,
        targetFormat: compatibleFormats[0] ?? "",
        status: compatibleFormats.length > 0 ? "In attesa" : "Non supportato",
      };
    });

    res.json({ files: results });
  });

  app.delete("/api/files/:fileId", async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId);
    const stored = storedFiles.get(fileId);
    if (stored) {
      await fsp.unlink(stored.inputPath).catch(() => {});
      if (stored.outputPath) await fsp.unlink(stored.outputPath).catch(() => {});
      storedFiles.delete(fileId);
    }
    res.json({ ok: true });
  });

  app.post("/api/convert", (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.items)
      ? (req.body.items as Array<{ fileId: string; targetFormat: string }>)
      : [];

    if (items.length === 0) {
      res.status(400).json({ error: "Nessun file valido da convertire." });
      return;
    }

    const jobId = crypto.randomUUID();
    const job: BatchJob = {
      jobId,
      items,
      results: new Map(),
      progress: 0,
      statusMessage: "Avvio conversione batch...",
      done: false,
      cancelToken: { cancelled: false },
      listeners: new Set(),
    };
    for (const item of items) {
      job.results.set(item.fileId, { fileId: item.fileId, status: "In attesa" });
    }
    batchJobs.set(jobId, job);

    // Run asynchronously so SSE listener can attach immediately
    setTimeout(() => {
      void runBatchJob(job);
    }, 30);

    res.json({ jobId });
  });

  app.get("/api/jobs/:jobId/events", (req: Request, res: Response) => {
    const job = batchJobs.get(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: "Job non trovato." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    // Send snapshot of current job state immediately
    for (const item of job.results.values()) {
      res.write(`data: ${JSON.stringify({ type: "item_update", item })}\n\n`);
    }
    res.write(
      `data: ${JSON.stringify({
        type: "progress",
        progress: job.progress,
        statusMessage: job.statusMessage,
      })}\n\n`
    );

    if (job.done) {
      res.write(
        `data: ${JSON.stringify({
          type: "done",
          progress: job.progress,
          statusMessage: job.statusMessage,
        })}\n\n`
      );
      res.end();
      return;
    }

    job.listeners.add(res);
    req.on("close", () => {
      job.listeners.delete(res);
    });
  });

  app.post("/api/jobs/:jobId/cancel", (req: Request, res: Response) => {
    const job = batchJobs.get(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: "Job non trovato." });
      return;
    }
    job.cancelToken.cancelled = true;
    if (job.cancelToken.activeProcess) {
      try {
        job.cancelToken.activeProcess.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    res.json({ ok: true });
  });

  app.get("/api/download/:fileId", (req: Request, res: Response) => {
    const stored = storedFiles.get(String(req.params.fileId));
    if (!stored?.outputPath || !fs.existsSync(stored.outputPath)) {
      res.status(404).json({ error: "File convertito non trovato." });
      return;
    }
    res.download(stored.outputPath, stored.outputName ?? path.basename(stored.outputPath));
  });

  app.get("/api/jobs/:jobId/download-all", (req: Request, res: Response) => {
    const job = batchJobs.get(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: "Job non trovato." });
      return;
    }

    const readyFiles = job.items
      .map((i) => storedFiles.get(i.fileId))
      .filter((f): f is StoredFile => Boolean(f?.outputPath && fs.existsSync(f.outputPath)));

    if (readyFiles.length === 0) {
      res.status(404).json({ error: "Nessun file convertito disponibile." });
      return;
    }

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="OmniConvert_Batch.zip"');

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on("error", () => {
      if (!res.headersSent) res.status(500).end();
    });
    archive.pipe(res);

    const usedNames = new Set<string>();
    for (const file of readyFiles) {
      let name = file.outputName ?? path.basename(file.outputPath!);
      if (usedNames.has(name)) {
        const parsed = path.parse(name);
        let idx = 1;
        while (usedNames.has(`${parsed.name}_${idx}${parsed.ext}`)) idx++;
        name = `${parsed.name}_${idx}${parsed.ext}`;
      }
      usedNames.add(name);
      archive.file(file.outputPath!, { name });
    }
    void archive.finalize();
  });

  app.use("/api", (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : "Errore interno del server.";
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? Number((err as { status: unknown }).status) || 500
        : 500;
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve("dist");
    app.use(express.static(distDir));
    app.get("/{*splat}", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`OmniConvert server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
