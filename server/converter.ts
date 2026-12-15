import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import AdmZip from "adm-zip";
import { TarArchive, ZipArchive } from "archiver";
import { Document as DocxDocument, HeadingLevel, Packer, Paragraph } from "docx";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { marked } from "marked";
import { PDFDocument } from "pdf-lib";
import PDFKitDocument from "pdfkit";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import sharp from "sharp";
import * as tar from "tar";
import { detectCategory, getExtension } from "../src/shared/formats.ts";

export class ConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversionError";
  }
}

export type ProgressCallback = (ratio: number, message: string) => void;

export interface CancelToken {
  cancelled: boolean;
  activeProcess?: ChildProcess;
}

export function detectFfmpeg(): { path: string | null; status: string } {
  const candidates = [process.env.FFMPEG_PATH, "/usr/bin/ffmpeg", "ffmpeg"].filter(
    (v): v is string => Boolean(v)
  );
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ["-version"], { stdio: "ignore", timeout: 4000 });
      return { path: candidate, status: `FFmpeg di sistema rilevato: ${candidate}` };
    } catch {
      // try next candidate
    }
  }
  return {
    path: null,
    status: "Binario FFmpeg non trovato nel PATH di sistema.",
  };
}

function buildUniqueOutputPath(
  originalName: string,
  targetFormat: string,
  outputDir: string
): string {
  fs.mkdirSync(outputDir, { recursive: true });
  const lower = originalName.toLowerCase();
  let stem: string;
  const compound = [".tar.gz", ".tar.bz2", ".tar.xz"].find((ext) => lower.endsWith(ext));
  if (compound) {
    stem = originalName.slice(0, -compound.length);
  } else {
    const parsed = path.parse(originalName);
    stem = parsed.name || "converted";
  }

  const sanitizedStem = stem.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  const ext = targetFormat.toLowerCase();
  let candidate = path.join(outputDir, `${sanitizedStem}.${ext}`);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(outputDir, `${sanitizedStem}_${counter}.${ext}`);
    counter += 1;
  }
  return candidate;
}

export async function convertFile(
  inputPath: string,
  originalName: string,
  targetFormat: string,
  outputDir: string,
  ffmpegPath: string | null,
  cancelToken: CancelToken,
  onProgress?: ProgressCallback
): Promise<{ outputPath: string; outputName: string }> {
  if (cancelToken.cancelled) {
    throw new ConversionError("Operazione annullata dall'utente.");
  }
  if (!fs.existsSync(inputPath)) {
    throw new ConversionError(`File sorgente non trovato: ${originalName}`);
  }

  const category = detectCategory(originalName);
  const targetFmt = targetFormat.trim().toUpperCase();
  const outputPath = buildUniqueOutputPath(originalName, targetFmt, outputDir);

  onProgress?.(0.05, `Avvio conversione [${category}] -> ${targetFmt}...`);

  if (category === "Immagine") {
    await convertImage(inputPath, originalName, outputPath, targetFmt, onProgress);
  } else if (category === "Documento") {
    await convertDocument(inputPath, originalName, outputPath, targetFmt, onProgress);
  } else if (category === "Archivio") {
    await convertArchive(inputPath, originalName, outputPath, targetFmt, onProgress);
  } else if (category === "Video" || category === "Audio") {
    await convertMedia(
      inputPath,
      outputPath,
      targetFmt,
      category,
      ffmpegPath,
      cancelToken,
      onProgress
    );
  } else {
    throw new ConversionError(`Formato file non supportato: ${getExtension(originalName)}`);
  }

  onProgress?.(1, `Completato: ${path.basename(outputPath)}`);
  return { outputPath, outputName: path.basename(outputPath) };
}

// -----------------------------------------------------------------------------
// 1. IMAGE ENGINE (sharp + pdf-lib + pure TS BMP/ICO codecs)
// -----------------------------------------------------------------------------
function decodeBmpToRawRgba(buf: Buffer): { data: Buffer; width: number; height: number } {
  if (buf.length < 54 || buf.toString("ascii", 0, 2) !== "BM") {
    throw new ConversionError("File BMP non valido o corrotto.");
  }
  const pixelOffset = buf.readUInt32LE(10);
  const width = buf.readInt32LE(18);
  const rawHeight = buf.readInt32LE(22);
  const bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);

  if (compression !== 0 && compression !== 3) {
    throw new ConversionError(`Compressione BMP (${compression}) non supportata.`);
  }
  if (bpp !== 24 && bpp !== 32) {
    throw new ConversionError(`Profondità colore BMP (${bpp}-bit) non supportata.`);
  }

  const absWidth = Math.abs(width);
  const absHeight = Math.abs(rawHeight);
  const topDown = rawHeight < 0;
  const bytesPerPixel = bpp / 8;
  const rowStride = Math.floor((bpp * absWidth + 31) / 32) * 4;
  const rgba = Buffer.alloc(absWidth * absHeight * 4);

  for (let y = 0; y < absHeight; y++) {
    const srcY = topDown ? y : absHeight - 1 - y;
    const rowStart = pixelOffset + srcY * rowStride;
    for (let x = 0; x < absWidth; x++) {
      const srcIdx = rowStart + x * bytesPerPixel;
      const dstIdx = (y * absWidth + x) * 4;
      rgba[dstIdx] = buf[srcIdx + 2] ?? 0; // R
      rgba[dstIdx + 1] = buf[srcIdx + 1] ?? 0; // G
      rgba[dstIdx + 2] = buf[srcIdx] ?? 0; // B
      rgba[dstIdx + 3] = bpp === 32 ? (buf[srcIdx + 3] ?? 255) : 255; // A
    }
  }
  return { data: rgba, width: absWidth, height: absHeight };
}

function encodeRawRgbToBmp(rgb: Buffer, width: number, height: number): Buffer {
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const out = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER
  out.write("BM", 0, "ascii");
  out.writeUInt32LE(fileSize, 2);
  out.writeUInt32LE(54, 10);

  // BITMAPINFOHEADER
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(0, 30);
  out.writeUInt32LE(pixelArraySize, 34);
  out.writeInt32LE(2835, 38);
  out.writeInt32LE(2835, 42);

  for (let y = 0; y < height; y++) {
    const dstRow = 54 + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 3;
      const dstIdx = dstRow + x * 3;
      out[dstIdx] = rgb[srcIdx + 2]; // B
      out[dstIdx + 1] = rgb[srcIdx + 1]; // G
      out[dstIdx + 2] = rgb[srcIdx]; // R
    }
  }
  return out;
}

function extractLargestImageFromIco(buf: Buffer): Buffer {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) {
    throw new ConversionError("File ICO non valido.");
  }
  const count = buf.readUInt16LE(4);
  if (count === 0) {
    throw new ConversionError("Archivio ICO vuoto.");
  }
  let bestOffset = 0;
  let bestSize = 0;
  let bestScore = -1;

  for (let i = 0; i < count; i++) {
    const entryOffset = 6 + i * 16;
    if (entryOffset + 16 > buf.length) break;
    const w = buf[entryOffset] === 0 ? 256 : buf[entryOffset];
    const h = buf[entryOffset + 1] === 0 ? 256 : buf[entryOffset + 1];
    const bytesInRes = buf.readUInt32LE(entryOffset + 8);
    const imageOffset = buf.readUInt32LE(entryOffset + 12);
    const score = w * h;
    if (score > bestScore && imageOffset + bytesInRes <= buf.length) {
      bestScore = score;
      bestOffset = imageOffset;
      bestSize = bytesInRes;
    }
  }

  const slice = buf.subarray(bestOffset, bestOffset + bestSize);
  // Check PNG signature
  if (slice.length >= 8 && slice[0] === 0x89 && slice[1] === 0x50) {
    return slice;
  }
  throw new ConversionError("Il file ICO contiene bitmap legacy DIB non PNG non supportato.");
}

function encodePngBuffersToIco(entries: Array<{ size: number; png: Buffer }>): Buffer {
  const headerSize = 6;
  const dirSize = entries.length * 16;
  const totalDataSize = entries.reduce((sum, e) => sum + e.png.length, 0);
  const out = Buffer.alloc(headerSize + dirSize + totalDataSize);

  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(entries.length, 4);

  let dataOffset = headerSize + dirSize;
  entries.forEach((entry, idx) => {
    const dirPos = headerSize + idx * 16;
    const dimByte = entry.size >= 256 ? 0 : entry.size;
    out[dirPos] = dimByte;
    out[dirPos + 1] = dimByte;
    out[dirPos + 2] = 0;
    out[dirPos + 3] = 0;
    out.writeUInt16LE(1, dirPos + 4);
    out.writeUInt16LE(32, dirPos + 6);
    out.writeUInt32LE(entry.png.length, dirPos + 8);
    out.writeUInt32LE(dataOffset, dirPos + 12);

    entry.png.copy(out, dataOffset);
    dataOffset += entry.png.length;
  });

  return out;
}

async function createSharpPipeline(srcPath: string, originalName: string, animated: boolean) {
  const ext = getExtension(originalName);
  if (ext === "bmp") {
    const raw = decodeBmpToRawRgba(await fsp.readFile(srcPath));
    return sharp(raw.data, {
      raw: { width: raw.width, height: raw.height, channels: 4 },
    });
  }
  if (ext === "ico") {
    const pngBuf = extractLargestImageFromIco(await fsp.readFile(srcPath));
    return sharp(pngBuf);
  }
  return sharp(srcPath, { animated });
}

async function convertImage(
  srcPath: string,
  originalName: string,
  dstPath: string,
  targetFmt: string,
  onProgress?: ProgressCallback
): Promise<void> {
  try {
    onProgress?.(0.35, "Elaborazione raster e profili colore...");
    const pipeline = await createSharpPipeline(srcPath, originalName, targetFmt === "GIF");

    onProgress?.(0.75, `Salvataggio immagine in ${targetFmt}...`);

    if (targetFmt === "PNG") {
      await pipeline.png().toFile(dstPath);
    } else if (targetFmt === "JPG" || targetFmt === "JPEG") {
      await pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 92, mozjpeg: true }).toFile(dstPath);
    } else if (targetFmt === "WEBP") {
      await pipeline.webp({ quality: 90 }).toFile(dstPath);
    } else if (targetFmt === "TIFF") {
      await pipeline.tiff({ compression: "lzw" }).toFile(dstPath);
    } else if (targetFmt === "GIF") {
      await pipeline.gif().toFile(dstPath);
    } else if (targetFmt === "BMP") {
      const { data, info } = await pipeline
        .flatten({ background: "#ffffff" })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const bmpBuf = encodeRawRgbToBmp(data, info.width, info.height);
      await fsp.writeFile(dstPath, bmpBuf);
    } else if (targetFmt === "ICO") {
      const sizes = [16, 32, 48, 64, 128, 256];
      const baseBuf = await pipeline.png().toBuffer();
      const entries = await Promise.all(
        sizes.map(async (sz) => ({
          size: sz,
          png: await sharp(baseBuf)
            .resize(sz, sz, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png()
            .toBuffer(),
        }))
      );
      await fsp.writeFile(dstPath, encodePngBuffersToIco(entries));
    } else if (targetFmt === "PDF") {
      const pngBuf = await pipeline.flatten({ background: "#ffffff" }).png().toBuffer();
      const pdfDoc = await PDFDocument.create();
      const embedded = await pdfDoc.embedPng(pngBuf);
      const page = pdfDoc.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: embedded.width,
        height: embedded.height,
      });
      await fsp.writeFile(dstPath, await pdfDoc.save());
    } else {
      throw new ConversionError(`Formato immagine non gestito: ${targetFmt}`);
    }
  } catch (err) {
    if (err instanceof ConversionError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new ConversionError(`Errore conversione immagine: ${msg}`);
  }
}

// -----------------------------------------------------------------------------
// 2. DOCUMENT & TABLE ENGINE (exceljs, pdfjs-dist, pdfkit, mammoth, docx, marked)
// -----------------------------------------------------------------------------
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const cleanText = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (cleanText[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function serializeCsv(rows: string[][]): string {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const str = String(cell ?? "");
          if (/[",\n\r]/.test(str)) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(",")
    )
    .join("\r\n");
}

async function readTabularRows(srcPath: string, srcExt: string): Promise<string[][]> {
  if (srcExt === "csv") {
    const raw = await fsp.readFile(srcPath, "utf-8");
    return parseCsv(raw);
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(srcPath);
  const ws = workbook.worksheets[0];
  if (!ws) return [];
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values as Array<ExcelJS.CellValue>;
    const cells = values.slice(1).map((cell) => {
      if (cell === null || cell === undefined) return "";
      if (typeof cell === "object" && "text" in cell && typeof cell.text === "string") {
        return cell.text;
      }
      if (typeof cell === "object" && "result" in cell) {
        return String(cell.result ?? "");
      }
      return String(cell);
    });
    rows.push(cells);
  });
  return rows;
}

async function extractDocumentText(srcPath: string, srcExt: string): Promise<string> {
  if (srcExt === "pdf") {
    const buf = await fsp.readFile(srcPath);
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      useWorkerFetch: false,
      verbosity: 0,
    });
    const pdf = await loadingTask.promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .filter(Boolean);
      if (strings.length > 0) {
        pages.push(strings.join(" "));
      }
    }
    return pages.join("\n\n");
  }

  if (srcExt === "docx") {
    const result = await mammoth.extractRawText({ path: srcPath });
    return result.value.trim();
  }

  if (srcExt === "html" || srcExt === "htm") {
    const raw = await fsp.readFile(srcPath, "utf-8");
    return raw
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>|<\/div>|<\/h[1-6]>|<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return await fsp.readFile(srcPath, "utf-8");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function renderTextToPdf(text: string, dstPath: string, title: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const doc = new PDFKitDocument({
      size: "A4",
      margin: 50,
      info: { Title: title },
    });
    const stream = fs.createWriteStream(dstPath);
    stream.on("finish", resolve);
    stream.on("error", reject);
    doc.on("error", reject);
    doc.pipe(stream);

    doc.font("Helvetica-Bold").fontSize(18).text(title, { align: "left" });
    doc.moveDown(0.8);
    doc.font("Helvetica").fontSize(10.5);

    const paragraphs = text.includes("\n\n") ? text.split("\n\n") : text.split(/\r?\n/);
    const nonEmpty = paragraphs.map((p) => p.trim()).filter(Boolean);
    if (nonEmpty.length === 0) {
      doc.text("(Documento vuoto)");
    } else {
      for (const para of nonEmpty) {
        doc.text(para, { lineGap: 4 });
        doc.moveDown(0.5);
      }
    }

    doc.end();
  });
}

async function renderTableToPdf(
  rows: string[][],
  dstPath: string,
  title: string
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const doc = new PDFKitDocument({
      size: "A4",
      margin: 36,
      info: { Title: title },
    });
    const stream = fs.createWriteStream(dstPath);
    stream.on("finish", resolve);
    stream.on("error", reject);
    doc.on("error", reject);
    doc.pipe(stream);

    doc.font("Helvetica-Bold").fontSize(16).text(title);
    doc.moveDown(0.6);

    if (rows.length === 0) {
      doc.font("Helvetica").fontSize(10).text("(Tabella vuota)");
      doc.end();
      return;
    }

    const limitedRows = rows.slice(0, 500);
    const maxCols = Math.max(...limitedRows.map((r) => r.length), 1);
    const usableWidth = doc.page.width - 72;
    const colWidth = usableWidth / maxCols;
    const rowHeight = 20;

    for (let rIdx = 0; rIdx < limitedRows.length; rIdx++) {
      if (doc.y + rowHeight > doc.page.height - 40) {
        doc.addPage();
      }
      const startY = doc.y;
      const row = limitedRows[rIdx];
      const isHeader = rIdx === 0;

      if (isHeader) {
        doc.rect(36, startY, usableWidth, rowHeight).fill("#1E293B");
      } else if (rIdx % 2 === 0) {
        doc.rect(36, startY, usableWidth, rowHeight).fill("#F8FAFC");
      }

      doc
        .font(isHeader ? "Helvetica-Bold" : "Helvetica")
        .fontSize(8)
        .fillColor(isHeader ? "#FFFFFF" : "#0F172A");

      for (let c = 0; c < maxCols; c++) {
        const val = (row[c] ?? "").slice(0, 48);
        doc.text(val, 36 + c * colWidth + 4, startY + 5, {
          width: colWidth - 8,
          height: rowHeight - 6,
          ellipsis: true,
        });
      }

      doc
        .strokeColor("#CBD5E1")
        .lineWidth(0.4)
        .rect(36, startY, usableWidth, rowHeight)
        .stroke();
      doc.y = startY + rowHeight;
    }

    doc.end();
  });
}

async function writeTextDocument(
  text: string,
  dstPath: string,
  targetFmt: string,
  title: string
): Promise<void> {
  if (targetFmt === "TXT" || targetFmt === "MD") {
    await fsp.writeFile(dstPath, text, "utf-8");
    return;
  }

  if (targetFmt === "HTML") {
    const htmlBody = await marked.parse(text);
    const fullHtml = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem;line-height:1.6;}</style>
</head>
<body>
${htmlBody}
</body>
</html>`;
    await fsp.writeFile(dstPath, fullHtml, "utf-8");
    return;
  }

  if (targetFmt === "DOCX") {
    const blocks = text
      .split("\n\n")
      .map((b) => b.trim())
      .filter(Boolean);
    const children = [
      new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
      ...blocks.map((b) => new Paragraph({ text: b })),
    ];
    const doc = new DocxDocument({ sections: [{ children }] });
    const buffer = await Packer.toBuffer(doc);
    await fsp.writeFile(dstPath, buffer);
    return;
  }

  if (targetFmt === "PDF") {
    await renderTextToPdf(text, dstPath, title);
    return;
  }

  if (targetFmt === "JSON") {
    const payload = {
      title,
      paragraphs: text
        .split("\n\n")
        .map((p) => p.trim())
        .filter(Boolean),
    };
    await fsp.writeFile(dstPath, JSON.stringify(payload, null, 2), "utf-8");
    return;
  }

  throw new ConversionError(`Formato documento di destinazione non gestito: ${targetFmt}`);
}

async function convertDocument(
  srcPath: string,
  originalName: string,
  dstPath: string,
  targetFmt: string,
  onProgress?: ProgressCallback
): Promise<void> {
  const srcExt = getExtension(originalName);
  const title = path.parse(originalName).name || "Documento";

  try {
    onProgress?.(0.25, "Estrazione struttura documento...");

    if (srcExt === "xlsx" || srcExt === "csv") {
      const rows = await readTabularRows(srcPath, srcExt);
      onProgress?.(0.65, `Esportazione tabella in ${targetFmt}...`);

      if (targetFmt === "CSV") {
        await fsp.writeFile(dstPath, serializeCsv(rows), "utf-8");
        return;
      }
      if (targetFmt === "XLSX") {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Foglio1");
        for (const r of rows) ws.addRow(r);
        await wb.xlsx.writeFile(dstPath);
        return;
      }
      if (targetFmt === "JSON") {
        const headers = rows[0] ?? [];
        const dataRows = rows.slice(1);
        const records = dataRows.map((row) => {
          const obj: Record<string, string> = {};
          const cols = Math.max(headers.length, row.length);
          for (let i = 0; i < cols; i++) {
            const key = headers[i]?.trim() || `col_${i + 1}`;
            obj[key] = row[i] ?? "";
          }
          return obj;
        });
        await fsp.writeFile(dstPath, JSON.stringify(records, null, 2), "utf-8");
        return;
      }
      if (targetFmt === "PDF") {
        await renderTableToPdf(rows, dstPath, title);
        return;
      }

      const plainText = rows.map((r) => r.join("\t")).join("\n");
      await writeTextDocument(plainText, dstPath, targetFmt, title);
      return;
    }

    const textContent = await extractDocumentText(srcPath, srcExt);
    onProgress?.(0.65, `Generazione documento ${targetFmt}...`);

    if (targetFmt === "CSV" || targetFmt === "XLSX") {
      const lines = textContent
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => [l]);
      if (targetFmt === "CSV") {
        await fsp.writeFile(dstPath, serializeCsv(lines), "utf-8");
      } else {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Foglio1");
        for (const r of lines) ws.addRow(r);
        await wb.xlsx.writeFile(dstPath);
      }
      return;
    }

    await writeTextDocument(textContent, dstPath, targetFmt, title);
  } catch (err) {
    if (err instanceof ConversionError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new ConversionError(`Errore conversione documento: ${msg}`);
  }
}

// -----------------------------------------------------------------------------
// 3. ARCHIVE ENGINE (adm-zip, tar, archiver)
// -----------------------------------------------------------------------------
async function extractArchiveSafely(
  srcPath: string,
  srcExt: string,
  originalName: string,
  extractDir: string
): Promise<void> {
  const baseResolved = path.resolve(extractDir);
  const ensureSafe = (entryName: string) => {
    const resolved = path.resolve(extractDir, entryName);
    if (resolved !== baseResolved && !resolved.startsWith(baseResolved + path.sep)) {
      throw new ConversionError(`Percorso non sicuro rilevato nell'archivio: ${entryName}`);
    }
  };

  if (srcExt === "zip") {
    const zip = new AdmZip(srcPath);
    for (const entry of zip.getEntries()) {
      ensureSafe(entry.entryName);
    }
    zip.extractAllTo(extractDir, true);
    return;
  }

  if (srcExt === "tar" || srcExt === "tar.gz" || srcExt === "tgz") {
    await tar.x({
      file: srcPath,
      cwd: extractDir,
      onReadEntry: (entry) => ensureSafe(entry.path),
    });
    return;
  }

  if (srcExt === "gz") {
    const rawGz = await fsp.readFile(srcPath);
    const decompressed = zlib.gunzipSync(rawGz);
    const baseName = path.basename(originalName, ".gz") || "file";
    await fsp.writeFile(path.join(extractDir, baseName), decompressed);
    return;
  }

  if (srcExt === "7z" || srcExt === "bz2" || srcExt === "xz" || srcExt === "tar.bz2" || srcExt === "tar.xz") {
    throw new ConversionError(
      `Il formato .${srcExt} richiede librerie native non presenti nel runtime web. Usa .zip, .tar, .tar.gz o .tgz.`
    );
  }

  throw new ConversionError(`Formato archivio sorgente non supportato: ${srcExt}`);
}

async function convertArchive(
  srcPath: string,
  originalName: string,
  dstPath: string,
  targetFmt: string,
  onProgress?: ProgressCallback
): Promise<void> {
  const srcExt = getExtension(originalName);
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "omniconvert_arc_"));
  try {
    onProgress?.(0.25, "Estrazione archivio sorgente in area temporanea...");
    await extractArchiveSafely(srcPath, srcExt, originalName, tempDir);

    onProgress?.(0.65, `Ricompressione archivio in ${targetFmt}...`);

    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(dstPath);
      const archive =
        targetFmt === "ZIP"
          ? new ZipArchive({ zlib: { level: 6 } })
          : targetFmt === "TAR"
            ? new TarArchive()
            : targetFmt === "TAR.GZ"
              ? new TarArchive({ gzip: true, gzipOptions: { level: 6 } })
              : null;

      if (!archive) {
        reject(new ConversionError(`Formato archivio di output non supportato: ${targetFmt}`));
        return;
      }

      output.on("close", resolve);
      output.on("error", reject);
      archive.on("error", reject);

      archive.pipe(output);
      archive.directory(tempDir, false);
      archive.finalize().catch(reject);
    });
  } catch (err) {
    if (err instanceof ConversionError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new ConversionError(`Errore conversione archivio: ${msg}`);
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

// -----------------------------------------------------------------------------
// 4. MEDIA ENGINE (FFmpeg)
// -----------------------------------------------------------------------------
function probeMediaDuration(ffmpegPath: string, srcPath: string): number | null {
  try {
    execFileSync(ffmpegPath, ["-hide_banner", "-i", srcPath], {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10000,
    });
  } catch (err: unknown) {
    const stderr =
      typeof err === "object" && err !== null && "stderr" in err
        ? String((err as { stderr: unknown }).stderr ?? "")
        : "";
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (match) {
      return (
        parseFloat(match[1]) * 3600 +
        parseFloat(match[2]) * 60 +
        parseFloat(match[3])
      );
    }
  }
  return null;
}

function buildFfmpegArgs(
  srcPath: string,
  dstPath: string,
  targetFmt: string,
  category: "Video" | "Audio"
): string[] {
  const base = ["-y", "-nostdin", "-hide_banner", "-i", srcPath];

  if (targetFmt === "GIF") {
    return [
      ...base,
      "-vf",
      "fps=12,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
      "-loop",
      "0",
      dstPath,
    ];
  }

  const audioCodecs: Record<string, string[]> = {
    MP3: ["-vn", "-c:a", "libmp3lame", "-q:a", "2"],
    WAV: ["-vn", "-c:a", "pcm_s16le"],
    AAC: ["-vn", "-c:a", "aac", "-b:a", "192k"],
    M4A: ["-vn", "-c:a", "aac", "-b:a", "192k"],
    FLAC: ["-vn", "-c:a", "flac"],
    OGG: ["-vn", "-c:a", "libvorbis", "-q:a", "5"],
    OPUS: ["-vn", "-c:a", "libopus", "-b:a", "128k"],
  };
  if (audioCodecs[targetFmt]) {
    return [...base, ...audioCodecs[targetFmt], dstPath];
  }

  const videoCodecs: Record<string, string[]> = {
    MP4: [
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
    ],
    MKV: ["-c:v", "libx264", "-preset", "fast", "-crf", "23", "-c:a", "aac", "-b:a", "160k"],
    MOV: [
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
    ],
    WEBM: [
      "-c:v",
      "libvpx-vp9",
      "-crf",
      "32",
      "-b:v",
      "0",
      "-deadline",
      "realtime",
      "-cpu-used",
      "4",
      "-c:a",
      "libopus",
      "-b:a",
      "128k",
    ],
    AVI: ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "libmp3lame", "-q:a", "3"],
  };
  if (videoCodecs[targetFmt]) {
    return [...base, ...videoCodecs[targetFmt], dstPath];
  }

  if (category === "Video") {
    return [...base, "-c:v", "libx264", "-preset", "fast", "-crf", "23", dstPath];
  }
  return [...base, dstPath];
}

async function convertMedia(
  srcPath: string,
  dstPath: string,
  targetFmt: string,
  category: "Video" | "Audio",
  ffmpegPath: string | null,
  cancelToken: CancelToken,
  onProgress?: ProgressCallback
): Promise<void> {
  if (!ffmpegPath) {
    throw new ConversionError("FFmpeg non disponibile nel sistema.");
  }

  const args = buildFfmpegArgs(srcPath, dstPath, targetFmt, category);
  const durationSec = probeMediaDuration(ffmpegPath, srcPath);
  const timePattern = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/;

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    cancelToken.activeProcess = proc;

    const stderrTail: string[] = [];
    let buffer = "";

    proc.stderr.on("data", (chunk: Buffer) => {
      if (cancelToken.cancelled) {
        proc.kill("SIGTERM");
        return;
      }
      buffer += chunk.toString("utf-8");
      const lines = buffer.split(/[\r\n]+/);
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        stderrTail.push(line);
        if (stderrTail.length > 15) stderrTail.shift();

        if (onProgress && durationSec && durationSec > 0) {
          const match = line.match(timePattern);
          if (match) {
            const elapsed =
              parseFloat(match[1]) * 3600 +
              parseFloat(match[2]) * 60 +
              parseFloat(match[3]);
            const ratio = Math.min(0.95, Math.max(0.1, elapsed / durationSec));
            onProgress(ratio, `Codifica FFmpeg in corso (${Math.round(ratio * 100)}%)...`);
          }
        }
      }
    });

    proc.on("error", (err) => {
      cancelToken.activeProcess = undefined;
      reject(new ConversionError(`Errore esecuzione FFmpeg: ${err.message}`));
    });

    proc.on("close", (code) => {
      cancelToken.activeProcess = undefined;
      if (cancelToken.cancelled) {
        reject(new ConversionError("Conversione multimediale annullata."));
        return;
      }
      if (code !== 0) {
        const detail = stderrTail.slice(-4).join("\n") || "Errore sconosciuto FFmpeg";
        reject(new ConversionError(`FFmpeg ha restituito codice ${code}:\n${detail}`));
        return;
      }
      resolve();
    });
  });
}
