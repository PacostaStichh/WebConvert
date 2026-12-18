import React, { useState } from "react";
import { ArrowRight, Upload } from "lucide-react";
import {
  CATEGORY_EXTENSIONS,
  TARGET_FORMATS,
  type FileCategory,
} from "../shared/formats";

type SupportedCategory = Exclude<FileCategory, "Sconosciuto">;

const CATEGORIES: {
  id: SupportedCategory;
  label: string;
  description: string;
}[] = [
  {
    id: "Video",
    label: "Video",
    description:
      "Transcodifica tra contenitori video moderni, crea GIF animate o estrai direttamente la traccia audio.",
  },
  {
    id: "Audio",
    label: "Audio",
    description:
      "Converti tra formati compressi ad alta efficienza e formati lossless senza perdita di qualità.",
  },
  {
    id: "Immagine",
    label: "Immagini",
    description:
      "Ottimizza immagini per il web in WEBP, genera icone ICO, esporta in PDF o cambia formato raster.",
  },
  {
    id: "Documento",
    label: "Documenti",
    description:
      "Trasforma documenti di testo, Markdown, HTML, fogli Excel, CSV e JSON in formati pronti alla condivisione.",
  },
  {
    id: "Archivio",
    label: "Archivi",
    description:
      "Riconfeziona archivi compressi tra ZIP, TAR e TAR.GZ mantenendo la struttura interna delle cartelle.",
  },
];

interface FormatCatalogProps {
  disabled: boolean;
  onSelectCategoryFiles: (accept: string) => void;
}

export function FormatCatalog({
  disabled,
  onSelectCategoryFiles,
}: FormatCatalogProps) {
  const [activeCategory, setActiveCategory] = useState<SupportedCategory>("Video");

  const activeMeta =
    CATEGORIES.find((c) => c.id === activeCategory) ?? CATEGORIES[0];
  const inputs = CATEGORY_EXTENSIONS[activeCategory];
  const outputs = TARGET_FORMATS[activeCategory];
  const acceptString = inputs.map((ext) => `.${ext}`).join(",");

  return (
    <section
      id="formati"
      className="scroll-mt-24 pt-12 border-t border-[#E2E8F0] dark:border-[#1E2738]"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
        <div className="max-w-xl">
          <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[#0E1525] dark:text-[#EDF2F7] text-balance">
            Formati supportati
          </h2>
          <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-[#526071] dark:text-[#94A3B8]">
            Esplora tutte le combinazioni di ingresso e uscita gestite nativamente da
            WebConvert senza installare software esterni.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Categorie di formati"
          className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#EAEFF5] dark:bg-[#141B29] border border-[#DCE3ED] dark:border-[#212B3D] w-fit"
        >
          {CATEGORIES.map((cat) => {
            const isActive = cat.id === activeCategory;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveCategory(cat.id)}
                className={`px-3.5 py-2 rounded-lg text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  isActive
                    ? "bg-white dark:bg-[#222D42] text-[#0E1525] dark:text-white shadow-xs"
                    : "text-[#526071] dark:text-[#94A3B8] hover:text-[#0E1525] dark:hover:text-[#EDF2F7]"
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-white dark:bg-[#121824] border border-[#E2E8F0] dark:border-[#212B3D] rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#E2E8F0] dark:border-[#212B3D]">
          <div>
            <h3 className="text-lg font-semibold text-[#0E1525] dark:text-[#EDF2F7]">
              {activeMeta.label}
            </h3>
            <p className="mt-1 text-sm text-[#526071] dark:text-[#94A3B8] max-w-2xl">
              {activeMeta.description}
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSelectCategoryFiles(acceptString)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0E1525] hover:bg-[#1E293B] dark:bg-[#EDF2F7] dark:hover:bg-white text-white dark:text-[#0E1525] text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <Upload className="w-4 h-4" />
            Carica {activeMeta.label.toLowerCase()}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-6 md:gap-8 pt-6 items-start">
          <div>
            <p className="text-xs font-semibold text-[#526071] dark:text-[#94A3B8] mb-3">
              Estensioni in ingresso ({inputs.length})
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-2 font-mono text-xs sm:text-[13px] font-medium text-[#0E1525] dark:text-[#DCE4F0]">
              {inputs.map((ext) => (
                <span key={ext} className="tabular-nums">
                  .{ext.toLowerCase()}
                </span>
              ))}
            </div>
          </div>

          <div
            className="hidden md:flex items-center justify-center self-center text-[#94A3B8] dark:text-[#475569]"
            aria-hidden="true"
          >
            <ArrowRight className="w-5 h-5" />
          </div>

          <div>
            <p className="text-xs font-semibold text-[#526071] dark:text-[#94A3B8] mb-3">
              Formati di destinazione ({outputs.length})
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-2 font-mono text-xs sm:text-[13px] font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
              {outputs.map((fmt) => (
                <span key={fmt} className="tabular-nums">
                  {fmt}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
