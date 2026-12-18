import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  File as FileIcon,
  FileAudio,
  FileText,
  FileVideo,
  FolderArchive,
  Image as ImageIcon,
  Loader2,
  Moon,
  Play,
  Square,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatFileSize, type FileCategory } from "./shared/formats";
import { FormatCatalog } from "./components/FormatCatalog";

type ItemStatus =
  | "In attesa"
  | "In corso"
  | "Completato"
  | "Errore"
  | "Annullato"
  | "Non supportato";

type QueueFilter = "all" | "pending" | "completed" | "errors";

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

const CATEGORY_ICON_STYLES: Record<FileCategory, string> = {
  Video: "bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172554]/60 dark:text-[#60A5FA]",
  Audio: "bg-[#ECFDF5] text-[#047857] dark:bg-[#064E3B]/50 dark:text-[#34D399]",
  Immagine: "bg-[#FFFBEB] text-[#B45309] dark:bg-[#451A03]/60 dark:text-[#FBBF24]",
  Documento: "bg-[#F0F9FF] text-[#0369A1] dark:bg-[#0C4A6E]/50 dark:text-[#38BDF8]",
  Archivio: "bg-[#F1F5F9] text-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1]",
  Sconosciuto: "bg-[#F1F5F9] text-[#64748B] dark:bg-[#1E293B] dark:text-[#94A3B8]",
};

function CategoryIcon({ category }: { category: FileCategory }) {
  const tone = CATEGORY_ICON_STYLES[category] ?? CATEGORY_ICON_STYLES.Sconosciuto;
  const iconProps = { className: "w-4 h-4 shrink-0" };

  let icon: React.ReactNode;
  switch (category) {
    case "Video":
      icon = <FileVideo {...iconProps} />;
      break;
    case "Audio":
      icon = <FileAudio {...iconProps} />;
      break;
    case "Immagine":
      icon = <ImageIcon {...iconProps} />;
      break;
    case "Documento":
      icon = <FileText {...iconProps} />;
      break;
    case "Archivio":
      icon = <FolderArchive {...iconProps} />;
      break;
    default:
      icon = <FileIcon {...iconProps} />;
  }

  return (
    <div
      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${tone}`}
      aria-hidden="true"
    >
      {icon}
    </div>
  );
}

function StatusLabel({ status }: { status: ItemStatus }) {
  switch (status) {
    case "Completato":
      return (
        <span className="inline-flex items-center gap-1 text-[#15803D] dark:text-[#4ADE80] font-medium">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Completato
        </span>
      );
    case "In corso":
      return (
        <span className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA] font-medium">
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
          In corso
        </span>
      );
    case "Errore":
      return (
        <span className="inline-flex items-center gap-1 text-[#DC2626] dark:text-[#F87171] font-medium">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Errore
        </span>
      );
    case "Annullato":
      return (
        <span className="inline-flex items-center gap-1 text-[#B45309] dark:text-[#FBBF24] font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Annullato
        </span>
      );
    case "Non supportato":
      return (
        <span className="inline-flex items-center gap-1 text-[#B45309] dark:text-[#FBBF24] font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Non supportato
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-[#526071] dark:text-[#94A3B8]">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          In attesa
        </span>
      );
  }
}

export default function App() {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null);
  const [isConverting, setIsConverting] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [isWindowDrag, setIsWindowDrag] = useState(false);
  const [progress, setProgress] = useState(0);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [lastCompletedJobId, setLastCompletedJobId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== "undefined"
      ? document.documentElement.classList.contains("dark")
      : true
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const categoryFileInputRef = useRef<HTMLInputElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dragDepthRef = useRef(0);

  const showToast = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 4800);
  }, []);

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      try {
        localStorage.setItem("webconvert-theme", next ? "dark" : "light");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const validItems = useMemo(
    () => queue.filter((item) => item.compatibleFormats.length > 0),
    [queue]
  );

  const totalSizeBytes = useMemo(
    () => queue.reduce((acc, item) => acc + item.sizeBytes, 0),
    [queue]
  );

  const categorySummary = useMemo(() => {
    if (validItems.length === 0) {
      return {
        label: queue.length === 0 ? "Nessun file" : "Nessun file compatibile",
        commonFormats: [] as string[],
        isMixed: false,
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
        label: cat,
        commonFormats: common,
        isMixed: false,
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
      commonFormats: union,
      isMixed: true,
    };
  }, [queue.length, validItems]);

  const globalSelectedFormat = useMemo(() => {
    if (validItems.length === 0 || categorySummary.commonFormats.length === 0) {
      return "";
    }
    const targets = new Set(validItems.map((item) => item.targetFormat));
    if (targets.size === 1) {
      const only = Array.from(targets)[0];
      if (categorySummary.commonFormats.includes(only)) {
        return only;
      }
    }
    return "";
  }, [validItems, categorySummary.commonFormats]);

  const completedItems = useMemo(
    () => queue.filter((item) => item.status === "Completato"),
    [queue]
  );

  const filterCounts = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let errors = 0;
    for (const item of queue) {
      if (item.status === "Completato") completed++;
      else if (
        item.status === "Errore" ||
        item.status === "Non supportato" ||
        item.status === "Annullato"
      ) {
        errors++;
      } else {
        pending++;
      }
    }
    return { all: queue.length, pending, completed, errors };
  }, [queue]);

  const filteredQueue = useMemo(() => {
    if (queueFilter === "all") return queue;
    if (queueFilter === "completed") {
      return queue.filter((item) => item.status === "Completato");
    }
    if (queueFilter === "errors") {
      return queue.filter(
        (item) =>
          item.status === "Errore" ||
          item.status === "Non supportato" ||
          item.status === "Annullato"
      );
    }
    return queue.filter(
      (item) => item.status === "In attesa" || item.status === "In corso"
    );
  }, [queue, queueFilter]);

  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const filesArray = Array.from(fileList);
      if (filesArray.length === 0 || isConverting) return;

      const filesToUpload: File[] = [];
      for (const file of filesArray) {
        const duplicate = queue.some(
          (existing) =>
            existing.fileName === file.name && existing.sizeBytes === file.size
        );
        if (!duplicate) {
          filesToUpload.push(file);
        }
      }

      if (filesToUpload.length === 0) {
        showToast("I file selezionati sono già presenti nella coda.", false);
        return;
      }

      const CHUNK_SIZE = 4 * 1024 * 1024;
      const uploadedItems: QueueItem[] = [];

      setIsUploading(true);
      setProgress(0);

      try {
        for (let fIdx = 0; fIdx < filesToUpload.length; fIdx++) {
          const file = filesToUpload[fIdx];
          setUploadingFileName(file.name);

          const initRes = await fetch("/api/upload/init", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileName: file.name, sizeBytes: file.size }),
          });
          if (!initRes.ok) {
            const errBody = await initRes.json().catch(() => ({}));
            throw new Error(
              (errBody as { error?: string }).error ||
                `Upload init fallito (HTTP ${initRes.status})`
            );
          }
          const { uploadId } = (await initRes.json()) as { uploadId: string };

          const totalBytes = file.size;
          let offset = 0;
          while (offset < totalBytes) {
            const end = Math.min(offset + CHUNK_SIZE, totalBytes);
            const chunkBlob = file.slice(offset, end);
            const chunkBuffer = await chunkBlob.arrayBuffer();

            const chunkRes = await fetch(
              `/api/upload/chunk/${encodeURIComponent(uploadId)}`,
              {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/octet-stream" },
                body: chunkBuffer,
              }
            );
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
          }

          const completeRes = await fetch(
            `/api/upload/complete/${encodeURIComponent(uploadId)}`,
            {
              method: "POST",
              credentials: "same-origin",
            }
          );
          if (!completeRes.ok) {
            const errBody = await completeRes.json().catch(() => ({}));
            throw new Error(
              (errBody as { error?: string }).error ||
                `Completamento upload fallito (HTTP ${completeRes.status})`
            );
          }

          const { file: uploadedItem } = (await completeRes.json()) as {
            file: QueueItem;
          };
          uploadedItems.push(uploadedItem);
        }

        if (uploadedItems.length > 0) {
          setQueue((prev) => [...prev, ...uploadedItems]);
          setQueueFilter("all");
          setProgress(0);
        }
      } catch (err) {
        if (uploadedItems.length > 0) {
          setQueue((prev) => [...prev, ...uploadedItems]);
        }
        const msg =
          err instanceof Error
            ? err.message
            : "Errore durante il caricamento dei file.";
        showToast(msg, true);
        setProgress(0);
      } finally {
        setIsUploading(false);
        setUploadingFileName(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (categoryFileInputRef.current) categoryFileInputRef.current.value = "";
      }
    },
    [isConverting, queue, showToast]
  );

  // Global drag-and-drop across the whole viewport
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      if (!isConverting && !isUploading) {
        setIsWindowDrag(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsWindowDrag(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsWindowDrag(false);
      setIsDragActive(false);
      if (!isConverting && !isUploading) {
        void handleUploadFiles(e.dataTransfer.files);
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [handleUploadFiles, isConverting, isUploading]);

  const handleGlobalFormatChange = (chosen: string) => {
    if (!chosen || isConverting) return;
    setQueue((prev) =>
      prev.map((item) =>
        item.compatibleFormats.includes(chosen)
          ? {
              ...item,
              targetFormat: chosen,
              status: item.status === "Completato" ? "In attesa" : item.status,
              errorMessage: undefined,
            }
          : item
      )
    );
  };

  const handleItemFormatChange = (fileId: string, chosen: string) => {
    setQueue((prev) =>
      prev.map((item) =>
        item.fileId === fileId
          ? {
              ...item,
              targetFormat: chosen,
              status: item.compatibleFormats.length ? "In attesa" : item.status,
              errorMessage: undefined,
            }
          : item
      )
    );
  };

  const handleRemoveItem = async (fileId: string) => {
    if (isConverting) return;
    setQueue((prev) => prev.filter((item) => item.fileId !== fileId));
    fetch(`/api/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }).catch(
      () => {}
    );
  };

  const handleClearQueue = () => {
    if (isConverting) return;
    for (const item of queue) {
      fetch(`/api/files/${encodeURIComponent(item.fileId)}`, {
        method: "DELETE",
      }).catch(() => {});
    }
    setQueue([]);
    setQueueFilter("all");
    setProgress(0);
    setLastCompletedJobId(null);
  };

  const handleStartConversion = async () => {
    if (isConverting || isUploading) return;
    const convertible = queue.filter(
      (item) => item.compatibleFormats.length > 0 && item.targetFormat
    );
    if (convertible.length === 0) {
      showToast("Nessun file valido da convertire.", true);
      return;
    }

    setIsConverting(true);
    setProgress(0);
    setLastCompletedJobId(null);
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
        throw new Error(`Impossibile avviare la conversione (HTTP ${res.status})`);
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
                `Conversione completata: ${data.completedOk}/${data.total} file pronti per il download.`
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
      const msg =
        err instanceof Error ? err.message : "Errore avvio conversione.";
      showToast(msg, true);
      setIsConverting(false);
    }
  };

  const handleCancelConversion = async () => {
    if (!isConverting || !activeJobId) return;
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
    link.download = "WebConvert_Batch.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const triggerFilePicker = () => {
    if (isConverting || isUploading) return;
    fileInputRef.current?.click();
  };

  const triggerCategoryPicker = (accept: string) => {
    if (isConverting || isUploading || !categoryFileInputRef.current) return;
    categoryFileInputRef.current.accept = accept;
    categoryFileInputRef.current.click();
  };

  const progressPercent = Math.round(Math.min(100, Math.max(0, progress * 100)));

  return (
    <div
      id="top"
      className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B0F17] text-[#0E1525] dark:text-[#EDF2F7] flex flex-col transition-colors duration-150"
    >
      {/* Hidden File Inputs */}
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
      <input
        ref={categoryFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleUploadFiles(e.target.files);
            document
              .getElementById("convertitore")
              ?.scrollIntoView({ behavior: "smooth" });
          }
        }}
      />

      {/* Full-Viewport Drag Overlay */}
      {isWindowDrag && (
        <div className="fixed inset-0 z-50 bg-[#0E1525]/55 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#121824] border-2 border-dashed border-[#1D4ED8] dark:border-[#3B82F6] p-10 text-center shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-xl bg-[#EFF6FF] dark:bg-[#172554]/60 text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center mb-4">
              <Upload className="w-7 h-7" />
            </div>
            <p className="font-display text-xl font-bold text-[#0E1525] dark:text-white">
              Rilascia qui i file
            </p>
            <p className="mt-1.5 text-sm text-[#526071] dark:text-[#94A3B8]">
              Verranno aggiunti automaticamente alla coda di conversione.
            </p>
          </div>
        </div>
      )}

      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-16 bg-[#F5F7FA]/90 dark:bg-[#0B0F17]/90 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#1E2738]">
        <div className="max-w-[1160px] mx-auto h-full px-5 sm:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Pure typographic wordmark (no OC box logo) */}
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-[#0E1525] dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded"
          >
            WebConvert
          </a>

          {/* Zone 2: Concise single-line nav links */}
          <nav
            aria-label="Navigazione principale"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#526071] dark:text-[#94A3B8]"
          >
            <a
              href="#convertitore"
              className="hover:text-[#0E1525] dark:hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Convertitore
            </a>
            <a
              href="#formati"
              className="hover:text-[#0E1525] dark:hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Formati
            </a>
            <a
              href="#guida"
              className="hover:text-[#0E1525] dark:hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              Come funziona
            </a>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={triggerFilePicker}
              disabled={isConverting || isUploading}
              className="px-4 py-2 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0B0F17]"
            >
              Aggiungi file
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1160px] mx-auto px-5 sm:px-8 pt-10 sm:pt-14 pb-20 space-y-16">
        {/* Clean Editorial Hero */}
        <section id="convertitore" className="scroll-mt-24">
          <div className="max-w-2xl mb-8 sm:mb-10">
            <h1 className="font-display text-4xl sm:text-[46px] leading-[1.08] font-bold tracking-tight text-[#0E1525] dark:text-white text-balance">
              WebConvert
            </h1>
            <p className="mt-3 text-base sm:text-[17px] leading-relaxed text-[#526071] dark:text-[#94A3B8]">
              Converti video, audio, immagini, documenti e archivi direttamente dal
              browser, con gestione in batch e avanzamento in tempo reale.
            </p>
          </div>

          {/* Two-Column Studio Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            {/* Left Column (7 cols): Dropzone + Structured Queue */}
            <div className="lg:col-span-7 space-y-6">
              {/* Dropzone */}
              <div
                role="button"
                tabIndex={0}
                aria-label="Seleziona o trascina i file da convertire"
                onClick={triggerFilePicker}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    triggerFilePicker();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isConverting && !isUploading) setIsDragActive(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setIsDragActive(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragActive(false);
                  if (!isConverting && !isUploading && e.dataTransfer.files?.length) {
                    void handleUploadFiles(e.dataTransfer.files);
                  }
                }}
                className={`group rounded-2xl border-2 border-dashed transition-colors duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  queue.length > 0 ? "px-6 py-6" : "px-6 py-12 sm:py-14"
                } ${
                  isDragActive
                    ? "bg-[#EFF6FF] dark:bg-[#172554]/40 border-[#1D4ED8] dark:border-[#3B82F6]"
                    : "bg-white dark:bg-[#121824] border-[#CBD5E1] dark:border-[#2A364D] hover:border-[#1D4ED8] dark:hover:border-[#3B82F6] hover:bg-[#FAFBFD] dark:hover:bg-[#151D2C]"
                } ${isConverting || isUploading ? "opacity-65 cursor-wait" : ""}`}
              >
                <div
                  className={`flex ${
                    queue.length > 0
                      ? "flex-row items-center justify-between gap-4 text-left"
                      : "flex-col items-center text-center gap-4"
                  }`}
                >
                  <div
                    className={`flex ${
                      queue.length > 0
                        ? "flex-row items-center gap-4"
                        : "flex-col items-center gap-4"
                    }`}
                  >
                    <div
                      className={`rounded-xl bg-[#EEF4FF] dark:bg-[#172554]/60 text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-[1.03] ${
                        queue.length > 0 ? "w-11 h-11" : "w-14 h-14"
                      }`}
                    >
                      {isUploading ? (
                        <Loader2 className="w-6 h-6 animate-spin" />
                      ) : (
                        <Upload className={queue.length > 0 ? "w-5 h-5" : "w-6 h-6"} />
                      )}
                    </div>

                    <div>
                      <p className="text-[15px] sm:text-base font-semibold text-[#0E1525] dark:text-white">
                        {isUploading
                          ? `Caricamento di ${uploadingFileName ?? "file"}...`
                          : queue.length > 0
                            ? "Aggiungi altri file alla coda"
                            : "Trascina qui i tuoi file o clicca per selezionarli"}
                      </p>
                      <p className="mt-1 text-xs sm:text-[13px] text-[#526071] dark:text-[#94A3B8]">
                        {isUploading
                          ? `Trasferimento in corso · ${progressPercent}%`
                          : "Video · Audio · Immagini · Documenti · Archivi"}
                      </p>
                    </div>
                  </div>

                  {queue.length > 0 && !isUploading && (
                    <span className="hidden sm:inline-flex items-center px-3.5 py-2 rounded-lg bg-[#F1F5F9] dark:bg-[#1E2738] text-xs font-semibold text-[#0E1525] dark:text-[#EDF2F7] whitespace-nowrap shrink-0 group-hover:bg-[#E2E8F0] dark:group-hover:bg-[#273349] transition-colors">
                      Sfoglia
                    </span>
                  )}
                </div>
              </div>

              {/* Queue Panel (Single Elevation, Hairline Dividers) */}
              <div
                id="coda"
                className="scroll-mt-24 bg-white dark:bg-[#121824] border border-[#E2E8F0] dark:border-[#212B3D] rounded-2xl overflow-hidden"
              >
                {/* Queue Header */}
                <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#212B3D] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="text-base font-semibold text-[#0E1525] dark:text-white">
                      Coda file
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-[#526071] dark:text-[#94A3B8]">
                      {queue.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {queue.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearQueue}
                        disabled={isConverting}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#526071] dark:text-[#94A3B8] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/40 transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Svuota coda
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Filter Bar (only when queue has items) */}
                {queue.length > 1 && (
                  <div className="px-5 py-2.5 bg-[#FAFBFD] dark:bg-[#0F141F] border-b border-[#E2E8F0] dark:border-[#212B3D] flex items-center gap-1.5 overflow-x-auto">
                    {(
                      [
                        { id: "all", label: "Tutti", count: filterCounts.all },
                        {
                          id: "pending",
                          label: "In attesa",
                          count: filterCounts.pending,
                        },
                        {
                          id: "completed",
                          label: "Completati",
                          count: filterCounts.completed,
                        },
                        {
                          id: "errors",
                          label: "Errori",
                          count: filterCounts.errors,
                        },
                      ] as const
                    ).map((tab) => {
                      const active = queueFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setQueueFilter(tab.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                            active
                              ? "bg-white dark:bg-[#1E2738] text-[#0E1525] dark:text-white border border-[#DCE3ED] dark:border-[#2D3B52]"
                              : "text-[#526071] dark:text-[#94A3B8] hover:text-[#0E1525] dark:hover:text-white border border-transparent"
                          }`}
                        >
                          {tab.label}
                          <span className="ml-1.5 font-mono tabular-nums text-[11px] opacity-75">
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Queue Rows or Empty State */}
                {queue.length === 0 ? (
                  <div className="px-6 py-12 text-center">
                    <p className="text-sm font-medium text-[#0E1525] dark:text-[#EDF2F7]">
                      La coda è vuota
                    </p>
                    <p className="mt-1 text-xs sm:text-[13px] text-[#526071] dark:text-[#94A3B8] max-w-sm mx-auto">
                      Carica uno o più file per impostare il formato di uscita e
                      avviare la conversione in batch.
                    </p>
                  </div>
                ) : filteredQueue.length === 0 ? (
                  <div className="px-6 py-10 text-center">
                    <p className="text-sm text-[#526071] dark:text-[#94A3B8]">
                      Nessun file corrisponde al filtro selezionato.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-[#E2E8F0] dark:divide-[#212B3D]">
                    {filteredQueue.map((item) => (
                      <li
                        key={item.fileId}
                        className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-[#161E2E] transition-colors duration-150"
                      >
                        <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                          <CategoryIcon category={item.category} />
                          <div className="min-w-0 flex-1">
                            <p
                              className="text-sm font-semibold text-[#0E1525] dark:text-[#EDF2F7] truncate"
                              title={item.fileName}
                            >
                              {item.fileName}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#526071] dark:text-[#94A3B8]">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatFileSize(item.sizeBytes)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <StatusLabel status={item.status} />
                            </div>
                            {item.errorMessage && (
                              <p className="mt-1 text-xs text-[#DC2626] dark:text-[#F87171] break-words">
                                {item.errorMessage}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 shrink-0 pl-12 sm:pl-0">
                          <div className="relative">
                            <select
                              aria-label={`Formato di destinazione per ${item.fileName}`}
                              value={
                                item.compatibleFormats.includes(item.targetFormat)
                                  ? item.targetFormat
                                  : ""
                              }
                              disabled={
                                isConverting || item.compatibleFormats.length === 0
                              }
                              onChange={(e) =>
                                handleItemFormatChange(item.fileId, e.target.value)
                              }
                              className="appearance-none h-9 min-w-[94px] pl-3 pr-8 rounded-lg bg-[#F1F5F9] dark:bg-[#1B2436] hover:bg-[#E7EEF7] dark:hover:bg-[#232F46] border border-[#DCE3ED] dark:border-[#2B374E] font-mono text-xs font-semibold text-[#0E1525] dark:text-[#EDF2F7] focus:outline-none focus:border-[#1D4ED8] dark:focus:border-[#3B82F6] disabled:opacity-45 transition-colors cursor-pointer"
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
                            <ChevronDown
                              className="w-3.5 h-3.5 text-[#526071] dark:text-[#94A3B8] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
                              aria-hidden="true"
                            />
                          </div>

                          {item.status === "Completato" ? (
                            <button
                              type="button"
                              onClick={() => handleDownloadFile(item.fileId)}
                              title={`Scarica ${item.outputName ?? "file"}`}
                              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] dark:bg-[#064E3B]/60 dark:hover:bg-[#065F46] text-[#15803D] dark:text-[#4ADE80] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Scarica
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isConverting}
                              onClick={() => handleRemoveItem(item.fileId)}
                              title="Rimuovi dalla coda"
                              aria-label={`Rimuovi ${item.fileName}`}
                              className="w-9 h-9 rounded-lg flex items-center justify-center text-[#64748B] dark:text-[#94A3B8] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/40 disabled:opacity-35 transition-colors duration-150 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Right Column (5 cols): Sticky Conversion Control Studio */}
            <aside className="lg:col-span-5 lg:sticky lg:top-24 bg-white dark:bg-[#121824] border border-[#E2E8F0] dark:border-[#212B3D] rounded-2xl p-6 space-y-6">
              <div>
                <h2 className="text-base font-semibold text-[#0E1525] dark:text-white">
                  Configurazione conversione
                </h2>
                <p className="mt-1 text-xs sm:text-[13px] text-[#526071] dark:text-[#94A3B8]">
                  Imposta un formato comune per tutto il batch oppure personalizzalo
                  riga per riga nella coda.
                </p>
              </div>

              {/* Interactive Format Matrix */}
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#0E1525] dark:text-[#EDF2F7]">
                    Formato di destinazione
                  </span>
                  <span className="text-[#526071] dark:text-[#94A3B8]">
                    {categorySummary.label}
                  </span>
                </div>

                {categorySummary.commonFormats.length === 0 ? (
                  <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0F141F] border border-[#E2E8F0] dark:border-[#212B3D] px-4 py-5 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Aggiungi almeno un file supportato per scegliere il formato di
                    destinazione.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {categorySummary.commonFormats.map((fmt) => {
                      const isSelected = globalSelectedFormat === fmt;
                      return (
                        <button
                          key={fmt}
                          type="button"
                          disabled={isConverting}
                          onClick={() => handleGlobalFormatChange(fmt)}
                          className={`h-10 px-2 rounded-xl font-mono text-xs font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                            isSelected
                              ? "bg-[#1D4ED8] dark:bg-[#2563EB] text-white border border-transparent"
                              : "bg-[#F5F7FA] dark:bg-[#182132] hover:bg-[#EAEFF6] dark:hover:bg-[#222E44] text-[#0E1525] dark:text-[#DCE4F0] border border-[#E2E8F0] dark:border-[#27344B]"
                          }`}
                        >
                          {fmt}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Clean Batch Summary (Tabular Numerals, Hairline Rows) */}
              <dl className="divide-y divide-[#E2E8F0] dark:divide-[#212B3D] border-y border-[#E2E8F0] dark:border-[#212B3D] text-sm">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-[#526071] dark:text-[#94A3B8]">File pronti</dt>
                  <dd className="font-mono text-xs sm:text-[13px] font-semibold tabular-nums text-[#0E1525] dark:text-white">
                    {validItems.length} / {queue.length}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-[#526071] dark:text-[#94A3B8]">
                    Dimensione totale
                  </dt>
                  <dd className="font-mono text-xs sm:text-[13px] font-semibold tabular-nums text-[#0E1525] dark:text-white">
                    {formatFileSize(totalSizeBytes)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-[#526071] dark:text-[#94A3B8]">
                    Formato batch
                  </dt>
                  <dd className="font-mono text-xs sm:text-[13px] font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                    {globalSelectedFormat ||
                      (validItems.length > 0 ? "Personalizzato" : "—")}
                  </dd>
                </div>
              </dl>

              {/* Progress Indicator (visible during upload or conversion) */}
              {(isUploading || isConverting || progress > 0) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#0E1525] dark:text-[#EDF2F7]">
                      {isUploading
                        ? "Caricamento file..."
                        : isConverting
                          ? "Conversione in corso..."
                          : "Operazione completata"}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                      {progressPercent}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#E8EDF5] dark:bg-[#1C2536] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#1D4ED8] dark:bg-[#3B82F6] transition-[width] duration-200"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleStartConversion}
                    disabled={validItems.length === 0 || isConverting || isUploading}
                    className="flex-1 h-12 px-5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] disabled:bg-[#CBD5E1] dark:disabled:bg-[#1E2738] disabled:text-[#64748B] dark:disabled:text-[#64748B] text-white font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#121824]"
                  >
                    {isConverting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Conversione...
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 fill-current" />
                        {validItems.length > 1
                          ? `Converti ${validItems.length} file`
                          : "Avvia conversione"}
                      </>
                    )}
                  </button>

                  {isConverting && (
                    <button
                      type="button"
                      onClick={handleCancelConversion}
                      className="h-12 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop
                    </button>
                  )}
                </div>

                {!isConverting && completedItems.length === 1 && (
                  <button
                    type="button"
                    onClick={() => handleDownloadFile(completedItems[0].fileId)}
                    className="w-full h-11 px-4 rounded-xl bg-[#ECFDF5] hover:bg-[#D1FAE5] dark:bg-[#064E3B]/50 dark:hover:bg-[#065F46]/70 border border-[#A7F3D0] dark:border-[#047857] text-[#15803D] dark:text-[#4ADE80] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap transition-colors duration-150 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Scarica file convertito
                  </button>
                )}

                {!isConverting &&
                  completedItems.length >= 2 &&
                  lastCompletedJobId && (
                    <button
                      type="button"
                      onClick={handleDownloadAll}
                      className="w-full h-11 px-4 rounded-xl bg-[#0E1525] hover:bg-[#1E293B] dark:bg-[#EDF2F7] dark:hover:bg-white text-white dark:text-[#0E1525] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap transition-colors duration-150 cursor-pointer"
                    >
                      <Archive className="w-4 h-4" />
                      Scarica archivio ZIP ({completedItems.length} file)
                    </button>
                  )}
              </div>
            </aside>
          </div>
        </section>

        {/* Interactive Supported Formats Reference */}
        <FormatCatalog
          disabled={isConverting || isUploading}
          onSelectCategoryFiles={triggerCategoryPicker}
        />

        {/* Editorial 3-Step Workflow Section */}
        <section
          id="guida"
          className="scroll-mt-24 pt-12 border-t border-[#E2E8F0] dark:border-[#1E2738]"
        >
          <div className="max-w-xl mb-8">
            <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#0E1525] dark:text-[#EDF2F7] text-balance">
              Come funziona
            </h2>
            <p className="mt-2 text-sm sm:text-[15px] text-[#526071] dark:text-[#94A3B8]">
              Un flusso lineare progettato per gestire file singoli o interi lotti
              senza passaggi superflui.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2">
            {[
              {
                step: "01. Carica i file",
                body: "Trascina i file in qualsiasi punto della finestra o selezionali dal dispositivo. Il caricamento a blocchi supporta anche file di grandi dimensioni.",
              },
              {
                step: "02. Imposta il formato",
                body: "Scegli un formato comune per l'intera coda con un clic oppure seleziona un formato specifico per ogni singolo file.",
              },
              {
                step: "03. Converti e scarica",
                body: "Segui l'avanzamento in diretta e scarica i file singolarmente oppure tutti insieme in un unico archivio ZIP.",
              },
            ].map((item) => (
              <div
                key={item.step}
                className="pt-5 border-t border-[#DCE3ED] dark:border-[#212B3D]"
              >
                <h3 className="text-base font-semibold text-[#0E1525] dark:text-white">
                  {item.step}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#526071] dark:text-[#94A3B8]">
                  {item.body}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-[#E2E8F0] dark:border-[#1E2738] bg-white/60 dark:bg-[#0E131D]">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-[#526071] dark:text-[#94A3B8]">
            <span className="font-display font-bold text-[#0E1525] dark:text-white">
              WebConvert
            </span>
            <span aria-hidden="true">·</span>
            <span>Conversione universale di file dal browser</span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#DCE3ED] dark:border-[#243045] bg-white dark:bg-[#141B29] hover:bg-[#F1F5F9] dark:hover:bg-[#1C2638] text-xs font-semibold text-[#0E1525] dark:text-[#EDF2F7] whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
          >
            {isDark ? (
              <>
                <Sun className="w-3.5 h-3.5" />
                Tema chiaro
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" />
                Tema scuro
              </>
            )}
          </button>
        </div>
      </footer>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-md w-[calc(100%-2.5rem)]"
        >
          <div
            className={`px-4 py-3.5 rounded-xl shadow-lg border text-sm font-medium flex items-center justify-between gap-3 ${
              toast.isError
                ? "bg-[#DC2626] border-[#B91C1C] text-white"
                : "bg-[#0E1525] dark:bg-[#EDF2F7] border-[#1E293B] dark:border-white text-white dark:text-[#0E1525]"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {toast.isError ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : (
                <ArrowRight className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Chiudi notifica"
              className="opacity-75 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
