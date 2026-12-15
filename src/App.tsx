import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowLeftRight,
  Download,
  File as FileIcon,
  FileAudio,
  FileText,
  FileVideo,
  FolderArchive,
  Image as ImageIcon,
  Play,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatFileSize, type FileCategory } from "./shared/formats";

type ItemStatus =
  | "In attesa"
  | "In corso"
  | "Completato"
  | "Errore"
  | "Annullato"
  | "Non supportato";

interface QueueItem {
  fileId: string;
  fileName: string;
  sizeBytes: number;
  category: FileCategory;
  compatibleFormats: string[];
  targetFormat: string;
  status: ItemStatus;
  outputName?: string;
  errorMessage?: string;
}

interface ToastState {
  message: string;
  isError: boolean;
}

const CATEGORY_TEXT_COLORS: Record<FileCategory, string> = {
  Video: "text-purple-400",
  Audio: "text-cyan-400",
  Immagine: "text-amber-400",
  Documento: "text-blue-400",
  Archivio: "text-teal-400",
  Sconosciuto: "text-zinc-400",
};

const STATUS_TEXT_COLORS: Record<ItemStatus, string> = {
  "In attesa": "text-zinc-400",
  "In corso": "text-indigo-300",
  Completato: "text-emerald-400",
  Errore: "text-red-400",
  Annullato: "text-amber-400",
  "Non supportato": "text-orange-400",
};

function CategoryIcon({ category }: { category: FileCategory }) {
  const colorClass = CATEGORY_TEXT_COLORS[category] ?? "text-zinc-400";
  const props = { className: `w-6 h-6 shrink-0 ${colorClass}` };
  switch (category) {
    case "Video":
      return <FileVideo {...props} />;
    case "Audio":
      return <FileAudio {...props} />;
    case "Immagine":
      return <ImageIcon {...props} />;
    case "Documento":
      return <FileText {...props} />;
    case "Archivio":
      return <FolderArchive {...props} />;
    default:
      return <FileIcon {...props} />;
  }
}

function nowTimestamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export default function App() {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState("Pronto per la conversione");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [lastCompletedJobId, setLastCompletedJobId] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const logContainerRef = useRef<HTMLDivElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const appendLog = useCallback((message: string) => {
    const entry = `[${nowTimestamp()}] ${message}`;
    setLogLines((prev) => {
      const next = [...prev, entry];
      return next.length > 120 ? next.slice(next.length - 120) : next;
    });
  }, []);

  const showToast = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 4500);
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data: { ffmpegStatus?: string }) => {
        appendLog(`Sistema inizializzato. ${data.ffmpegStatus ?? "Pronto."}`);
      })
      .catch(() => {
        appendLog("Sistema inizializzato.");
      });

    return () => {
      eventSourceRef.current?.close();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [appendLog]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logLines]);

  const validItems = useMemo(
    () => queue.filter((item) => item.compatibleFormats.length > 0),
    [queue]
  );

  const categorySummary = useMemo(() => {
    if (validItems.length === 0) {
      return {
        label: queue.length === 0 ? "Nessun file" : "Nessun file valido",
        colorClass: "text-zinc-400",
        commonFormats: [] as string[],
      };
    }

    const categories = Array.from(new Set(validItems.map((i) => i.category)));
    if (categories.length === 1) {
      const cat = categories[0];
      let common = [...validItems[0].compatibleFormats];
      for (const item of validItems.slice(1)) {
        common = common.filter((f) => item.compatibleFormats.includes(f));
      }
      return {
        label: `Categoria: ${cat}`,
        colorClass: CATEGORY_TEXT_COLORS[cat] ?? "text-indigo-300",
        commonFormats: common,
      };
    }

    const seen = new Set<string>();
    const union: string[] = [];
    for (const item of validItems) {
      for (const fmt of item.compatibleFormats) {
        if (!seen.has(fmt)) {
          seen.add(fmt);
          union.push(fmt);
        }
      }
    }
    return {
      label: `Misto (${categories.length} categorie)`,
      colorClass: "text-orange-300",
      commonFormats: union,
    };
  }, [queue.length, validItems]);

  const globalSelectedFormat = useMemo(() => {
    if (validItems.length === 0 || categorySummary.commonFormats.length === 0) {
      return "";
    }
    const first = validItems[0].targetFormat;
    return categorySummary.commonFormats.includes(first)
      ? first
      : categorySummary.commonFormats[0];
  }, [validItems, categorySummary.commonFormats]);

  const completedCount = useMemo(
    () => queue.filter((item) => item.status === "Completato").length,
    [queue]
  );

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const filesArray = Array.from(fileList);
    if (filesArray.length === 0 || isConverting) return;

    const filesToUpload: File[] = [];
    for (const file of filesArray) {
      const duplicate = queue.some(
        (existing) => existing.fileName === file.name && existing.sizeBytes === file.size
      );
      if (!duplicate) {
        filesToUpload.push(file);
      }
    }

    if (filesToUpload.length === 0) {
      showToast("I file selezionati sono già presenti nella coda.", false);
      return;
    }

    const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks (safe under proxy 32MB limit)
    const uploadedItems: QueueItem[] = [];

    setIsUploading(true);
    setProgress(0);

    try {
      for (let fIdx = 0; fIdx < filesToUpload.length; fIdx++) {
        const file = filesToUpload[fIdx];
        setStatusLabel(
          `Caricamento [${fIdx + 1}/${filesToUpload.length}] ${file.name}...`
        );

        const initRes = await fetch("/api/upload/init", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: file.name, sizeBytes: file.size }),
        });
        if (!initRes.ok) {
          const errBody = await initRes.json().catch(() => ({}));
          throw new Error(
            (errBody as { error?: string }).error || `Upload init fallito (HTTP ${initRes.status})`
          );
        }
        const { uploadId } = (await initRes.json()) as { uploadId: string };

        const totalBytes = file.size;
        let offset = 0;
        while (offset < totalBytes) {
          const end = Math.min(offset + CHUNK_SIZE, totalBytes);
          const chunkBlob = file.slice(offset, end);
          const chunkBuffer = await chunkBlob.arrayBuffer();

          const chunkRes = await fetch(`/api/upload/chunk/${encodeURIComponent(uploadId)}`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/octet-stream" },
            body: chunkBuffer,
          });
          if (!chunkRes.ok) {
            const errBody = await chunkRes.json().catch(() => ({}));
            throw new Error(
              (errBody as { error?: string }).error ||
                `Errore invio chunk (HTTP ${chunkRes.status})`
            );
          }

          offset = end;
          const fileRatio = totalBytes > 0 ? offset / totalBytes : 1;
          const overallRatio = (fIdx + fileRatio) / filesToUpload.length;
          setProgress(overallRatio);
          setStatusLabel(
            `Caricamento [${fIdx + 1}/${filesToUpload.length}] ${file.name} (${Math.round(fileRatio * 100)}%)`
          );
        }

        const completeRes = await fetch(`/api/upload/complete/${encodeURIComponent(uploadId)}`, {
          method: "POST",
          credentials: "same-origin",
        });
        if (!completeRes.ok) {
          const errBody = await completeRes.json().catch(() => ({}));
          throw new Error(
            (errBody as { error?: string }).error ||
              `Completamento upload fallito (HTTP ${completeRes.status})`
          );
        }

        const { file: uploadedItem } = (await completeRes.json()) as { file: QueueItem };
        uploadedItems.push(uploadedItem);
      }

      if (uploadedItems.length > 0) {
        setQueue((prev) => [...prev, ...uploadedItems]);
        appendLog(`Aggiunti ${uploadedItems.length} file alla coda.`);
        setStatusLabel("Pronto per la conversione");
        setProgress(0);
      }
    } catch (err) {
      if (uploadedItems.length > 0) {
        setQueue((prev) => [...prev, ...uploadedItems]);
        appendLog(`Aggiunti ${uploadedItems.length} file alla coda.`);
      }
      const msg = err instanceof Error ? err.message : "Errore durante il caricamento.";
      appendLog(`ERRORE upload: ${msg}`);
      showToast(msg, true);
      setStatusLabel("Errore caricamento file");
      setProgress(0);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleGlobalFormatChange = (chosen: string) => {
    if (!chosen) return;
    setQueue((prev) =>
      prev.map((item) =>
        item.compatibleFormats.includes(chosen) && item.status !== "Completato"
          ? { ...item, targetFormat: chosen }
          : item
      )
    );
  };

  const handleItemFormatChange = (fileId: string, chosen: string) => {
    setQueue((prev) =>
      prev.map((item) =>
        item.fileId === fileId
          ? { ...item, targetFormat: chosen, status: item.compatibleFormats.length ? "In attesa" : item.status }
          : item
      )
    );
  };

  const handleRemoveItem = async (fileId: string) => {
    if (isConverting) return;
    const target = queue.find((item) => item.fileId === fileId);
    setQueue((prev) => prev.filter((item) => item.fileId !== fileId));
    if (target) {
      appendLog(`Rimosso dalla coda: ${target.fileName}`);
    }
    fetch(`/api/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }).catch(() => {});
  };

  const handleClearQueue = () => {
    if (isConverting) return;
    for (const item of queue) {
      fetch(`/api/files/${encodeURIComponent(item.fileId)}`, { method: "DELETE" }).catch(() => {});
    }
    setQueue([]);
    setProgress(0);
    setLastCompletedJobId(null);
    setStatusLabel("Coda svuotata");
  };

  const handleStartConversion = async () => {
    if (isConverting || isUploading) return;
    const convertible = queue.filter((item) => item.compatibleFormats.length > 0 && item.targetFormat);
    if (convertible.length === 0) {
      showToast("Nessun file valido da convertire.", true);
      return;
    }

    setIsConverting(true);
    setProgress(0);
    setLastCompletedJobId(null);
    setStatusLabel("Avvio conversione...");
    setQueue((prev) =>
      prev.map((item) =>
        item.compatibleFormats.length > 0 && item.targetFormat
          ? { ...item, status: "In attesa", errorMessage: undefined }
          : item
      )
    );

    try {
      const res = await fetch("/api/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: convertible.map((item) => ({
            fileId: item.fileId,
            targetFormat: item.targetFormat,
          })),
        }),
      });
      if (!res.ok) {
        throw new Error(`Impossibile avviare il job (HTTP ${res.status})`);
      }

      const { jobId } = (await res.json()) as { jobId: string };
      setActiveJobId(jobId);

      eventSourceRef.current?.close();
      const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data) as {
            type: string;
            progress?: number;
            statusMessage?: string;
            log?: string;
            completedOk?: number;
            total?: number;
            item?: {
              fileId: string;
              status: ItemStatus;
              outputName?: string;
              errorMessage?: string;
            };
          };

          if (typeof data.progress === "number") {
            setProgress(data.progress);
          }
          if (data.statusMessage) {
            setStatusLabel(data.statusMessage);
          }
          if (data.log) {
            appendLog(data.log);
          }
          if (data.item) {
            const update = data.item;
            setQueue((prev) =>
              prev.map((q) =>
                q.fileId === update.fileId
                  ? {
                      ...q,
                      status: update.status,
                      outputName: update.outputName ?? q.outputName,
                      errorMessage: update.errorMessage,
                    }
                  : q
              )
            );
          }

          if (data.type === "done") {
            es.close();
            eventSourceRef.current = null;
            setIsConverting(false);
            setActiveJobId(null);
            if ((data.completedOk ?? 0) > 0) {
              setLastCompletedJobId(jobId);
              showToast(
                `Conversione terminata: ${data.completedOk}/${data.total} file pronti per il download!`
              );
            }
          }
        } catch {
          // ignore malformed SSE event
        }
      };

      es.onerror = () => {
        es.close();
        eventSourceRef.current = null;
        setIsConverting(false);
        setActiveJobId(null);
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Errore avvio conversione.";
      appendLog(`ERRORE: ${msg}`);
      showToast(msg, true);
      setIsConverting(false);
    }
  };

  const handleCancelConversion = async () => {
    if (!isConverting || !activeJobId) return;
    appendLog("Richiesta interruzione conversione in corso...");
    setStatusLabel("Annullamento in corso...");
    try {
      await fetch(`/api/jobs/${encodeURIComponent(activeJobId)}/cancel`, {
        method: "POST",
      });
    } catch {
      // ignore
    }
  };

  const handleDownloadFile = (fileId: string) => {
    const link = document.createElement("a");
    link.href = `/api/download/${encodeURIComponent(fileId)}`;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleDownloadAll = () => {
    if (!lastCompletedJobId) return;
    const link = document.createElement("a");
    link.href = `/api/jobs/${encodeURIComponent(lastCompletedJobId)}/download-all`;
    link.download = "OmniConvert_Batch.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div className="min-h-screen bg-[#0F1117] text-slate-100 flex flex-col">
      {/* AppBar Material Design 3 */}
      <header className="sticky top-0 z-20 bg-[#161922]/95 backdrop-blur border-b border-[#262B38]">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ArrowLeftRight className="w-5 h-5 text-indigo-300" />
            <h1 className="text-lg font-bold tracking-tight text-white">OmniConvert</h1>
          </div>
          <button
            type="button"
            onClick={handleClearQueue}
            disabled={isConverting || queue.length === 0}
            title="Svuota coda"
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 disabled:opacity-40 disabled:pointer-events-none transition"
          >
            <Trash2 className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-2xl mx-auto p-3.5 space-y-3.5">
        {/* Dropzone / File Selection Area */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => !isConverting && !isUploading && fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !isConverting && !isUploading) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isConverting) setIsDragActive(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragActive(false);
            if (!isConverting && e.dataTransfer.files?.length) {
              void handleUploadFiles(e.dataTransfer.files);
            }
          }}
          className={`rounded-[18px] border-[1.5px] px-4 py-6 text-center cursor-pointer transition select-none ${
            isDragActive
              ? "bg-indigo-950/50 border-indigo-300"
              : "bg-[#1A1F2E] border-indigo-400/80 hover:border-indigo-300 hover:bg-[#1E2436]"
          } ${isConverting || isUploading ? "opacity-60 cursor-wait" : ""}`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleUploadFiles(e.target.files);
              }
            }}
          />
          <div className="flex flex-col items-center gap-2">
            <div className="w-14 h-14 rounded-full bg-indigo-400/15 flex items-center justify-center">
              <Upload className="w-8 h-8 text-indigo-300" />
            </div>
            <p className="text-base font-semibold text-white">
              {isUploading ? "Caricamento file in corso..." : "Tocca o trascina qui i file"}
            </p>
            <p className="text-xs text-zinc-400">
              Video • Audio • Immagini • Documenti • Archivi
            </p>
          </div>
        </div>

        {/* Batch Format Configuration */}
        <section className="bg-[#161922] rounded-[14px] p-3.5 border border-[#262B38] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Configurazione Output</h2>
            <span
              className={`bg-[#232838] rounded-lg px-2.5 py-1 text-xs font-semibold ${categorySummary.colorClass}`}
            >
              {categorySummary.label}
            </span>
          </div>

          <div>
            <label htmlFor="global-format" className="block text-[11px] text-zinc-400 mb-1">
              Formato di destinazione
            </label>
            <select
              id="global-format"
              value={globalSelectedFormat}
              disabled={validItems.length === 0 || isConverting}
              onChange={(e) => handleGlobalFormatChange(e.target.value)}
              className="w-full h-11 rounded-xl bg-[#0F1117] border border-[#262B38] px-3 text-sm text-white focus:outline-none focus:border-indigo-400 disabled:opacity-50"
            >
              {categorySummary.commonFormats.length === 0 ? (
                <option value="">Scegli formato</option>
              ) : (
                categorySummary.commonFormats.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {fmt}
                  </option>
                ))
              )}
            </select>
          </div>
        </section>

        {/* Action & Progress Section */}
        <section className="bg-[#161922] rounded-[14px] p-3.5 border border-[#262B38] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-zinc-400 truncate">{statusLabel}</p>
            {isConverting && (
              <span className="text-xs font-mono text-indigo-300 shrink-0">
                {Math.round(progress * 100)}%
              </span>
            )}
          </div>

          <div className="w-full h-2 bg-[#232838] rounded-full overflow-hidden">
            <div
              className="h-full bg-indigo-400 rounded-full transition-all duration-200"
              style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={handleStartConversion}
              disabled={validItems.length === 0 || isConverting || isUploading}
              className="flex-1 min-w-[180px] h-12 rounded-[14px] bg-indigo-500 hover:bg-indigo-400 disabled:bg-[#252A37] disabled:text-zinc-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
            >
              <Play className="w-4 h-4 fill-current" />
              Avvia Conversione
            </button>

            {isConverting && (
              <button
                type="button"
                onClick={handleCancelConversion}
                className="h-12 px-4 rounded-[14px] border border-red-400/40 text-red-300 hover:bg-red-500/10 font-semibold text-sm flex items-center gap-1.5 transition cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                Stop
              </button>
            )}

            {!isConverting && completedCount >= 2 && lastCompletedJobId && (
              <button
                type="button"
                onClick={handleDownloadAll}
                className="h-12 px-4 rounded-[14px] bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center gap-2 transition cursor-pointer"
              >
                <Archive className="w-4 h-4" />
                Scarica ZIP ({completedCount})
              </button>
            )}
          </div>
        </section>

        {/* Queue List */}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-zinc-200 px-0.5">
            Coda file ({queue.length})
          </h2>

          {queue.length === 0 ? (
            <div className="py-5 text-center text-xs text-zinc-500">
              Nessun file selezionato.
            </div>
          ) : (
            <div className="space-y-2">
              {queue.map((item) => (
                <div
                  key={item.fileId}
                  className="bg-[#161922] rounded-xl p-2.5 border border-[#262B38] flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <CategoryIcon category={item.category} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-white truncate">
                        {item.fileName}
                      </p>
                      <p className={`text-[11px] truncate ${STATUS_TEXT_COLORS[item.status]}`}>
                        {item.category} • {formatFileSize(item.sizeBytes)} • {item.status}
                      </p>
                      {item.errorMessage && (
                        <p className="text-[11px] text-red-400/90 mt-0.5 break-words">
                          {item.errorMessage}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      value={
                        item.compatibleFormats.includes(item.targetFormat)
                          ? item.targetFormat
                          : ""
                      }
                      disabled={isConverting || item.compatibleFormats.length === 0}
                      onChange={(e) => handleItemFormatChange(item.fileId, e.target.value)}
                      className="w-[96px] h-9 rounded-[10px] bg-[#0F1117] border border-[#262B38] px-2 text-xs text-white focus:outline-none focus:border-indigo-400 disabled:opacity-50"
                    >
                      {item.compatibleFormats.length === 0 ? (
                        <option value="">N/D</option>
                      ) : (
                        item.compatibleFormats.map((fmt) => (
                          <option key={fmt} value={fmt}>
                            {fmt}
                          </option>
                        ))
                      )}
                    </select>

                    {item.status === "Completato" ? (
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(item.fileId)}
                        title={`Scarica ${item.outputName ?? "file"}`}
                        className="p-2 rounded-lg text-emerald-400 hover:bg-emerald-500/10 transition cursor-pointer"
                      >
                        <Download className="w-5 h-5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isConverting}
                        onClick={() => handleRemoveItem(item.fileId)}
                        title="Rimuovi"
                        className="p-2 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/5 disabled:opacity-40 transition cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Activity Log Card */}
        <section className="bg-[#12151E] rounded-[14px] p-3 border border-[#262B38] space-y-1.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Terminal className="w-4 h-4 text-indigo-300" />
              <span className="text-xs font-semibold text-white">Log attività</span>
            </div>
            <button
              type="button"
              onClick={() => setLogLines([])}
              className="text-xs text-indigo-300 hover:text-indigo-200 px-2 py-1 rounded hover:bg-white/5 transition cursor-pointer"
            >
              Pulisci
            </button>
          </div>
          <div
            ref={logContainerRef}
            className="h-32 overflow-y-auto font-mono text-[11px] leading-relaxed text-zinc-300 whitespace-pre-wrap select-text pr-1"
          >
            {logLines.join("\n")}
          </div>
        </section>
      </main>

      {/* Snackbar Toast */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100%-2rem)]">
          <div
            className={`px-4 py-3 rounded-xl shadow-lg text-sm font-medium text-white flex items-center justify-between gap-3 ${
              toast.isError ? "bg-red-700" : "bg-indigo-700"
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-white/80 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
