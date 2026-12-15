export type FileCategory =
  | "Video"
  | "Audio"
  | "Immagine"
  | "Documento"
  | "Archivio"
  | "Sconosciuto";

export const CATEGORY_EXTENSIONS: Record<Exclude<FileCategory, "Sconosciuto">, string[]> = {
  Video: ["mp4", "mkv", "avi", "mov", "webm", "flv", "wmv", "m4v", "3gp", "ts"],
  Audio: ["mp3", "wav", "aac", "flac", "ogg", "m4a", "opus", "wma", "aiff"],
  Immagine: ["png", "jpg", "jpeg", "webp", "ico", "bmp", "tiff", "tif", "gif"],
  Documento: ["pdf", "docx", "txt", "md", "markdown", "html", "htm", "xlsx", "csv", "json"],
  Archivio: ["zip", "tar", "gz", "tgz", "bz2", "xz", "7z"],
};

export const TARGET_FORMATS: Record<Exclude<FileCategory, "Sconosciuto">, string[]> = {
  Video: ["MP4", "MKV", "WEBM", "MOV", "AVI", "GIF", "MP3", "WAV", "AAC", "FLAC", "OGG"],
  Audio: ["MP3", "WAV", "AAC", "FLAC", "OGG", "M4A", "OPUS"],
  Immagine: ["PNG", "JPG", "WEBP", "ICO", "BMP", "TIFF", "GIF", "PDF"],
  Documento: ["PDF", "DOCX", "TXT", "MD", "HTML", "XLSX", "CSV", "JSON"],
  Archivio: ["ZIP", "TAR", "TAR.GZ"],
};

export function getExtension(filePath: string): string {
  const lowerName = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  for (const compound of [".tar.gz", ".tar.bz2", ".tar.xz"]) {
    if (lowerName.endsWith(compound)) {
      return compound.slice(1);
    }
  }
  const dotIdx = lowerName.lastIndexOf(".");
  return dotIdx >= 0 ? lowerName.slice(dotIdx + 1) : "";
}

export function detectCategory(filePath: string): FileCategory {
  const ext = getExtension(filePath);
  if (ext === "tar.gz" || ext === "tar.bz2" || ext === "tar.xz") {
    return "Archivio";
  }
  for (const [category, extensions] of Object.entries(CATEGORY_EXTENSIONS)) {
    if (extensions.includes(ext)) {
      return category as Exclude<FileCategory, "Sconosciuto">;
    }
  }
  return "Sconosciuto";
}

export function getCompatibleFormats(filePath: string): string[] {
  const category = detectCategory(filePath);
  if (category === "Sconosciuto") {
    return [];
  }

  let srcExt = getExtension(filePath).toUpperCase();
  if (srcExt === "JPEG") srcExt = "JPG";
  if (srcExt === "TIF") srcExt = "TIFF";
  if (srcExt === "MARKDOWN") srcExt = "MD";
  if (srcExt === "HTM") srcExt = "HTML";
  if (srcExt === "TGZ") srcExt = "TAR.GZ";

  const formats = TARGET_FORMATS[category] ?? [];
  if (category === "Video" || category === "Audio" || category === "Immagine") {
    return [...formats];
  }
  return formats.filter((fmt) => fmt !== srcExt);
}

export function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }
  let size = sizeBytes;
  for (const unit of ["KB", "MB", "GB"]) {
    size /= 1024;
    if (size < 1024) {
      return `${size.toFixed(1)} ${unit}`;
    }
  }
  return `${size.toFixed(1)} TB`;
}
