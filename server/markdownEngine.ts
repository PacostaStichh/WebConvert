import fsp from "node:fs/promises";
import path from "node:path";
import pdf2md from "@opendocsg/pdf2md";
import { gfm } from "@joplin/turndown-plugin-gfm";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import TurndownService from "turndown";

function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
  });
  td.use(gfm);
  td.remove(["script", "style", "noscript", "iframe"]);
  return td;
}

function normalizeMarkdown(raw: string): string {
  return (
    raw
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\u00a0/g, " ")
      // Strip invisible control chars except newline and tab
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
      // Trim trailing whitespace on every line
      .split("\n")
      .map((line) => line.replace(/[ \t]+$/g, ""))
      .join("\n")
      // Normalize bullet symbols at start of lines into standard markdown lists
      .replace(/^([ \t]*)[•▪●◦‣]\s+/gm, "$1- ")
      // Collapse excessive empty lines
      .replace(/\n{3,}/g, "\n\n")
      .trim() + "\n"
  );
}

function escapeMdCell(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/\s+/g, " ")
    .trim();
}

export function rowsToMarkdownTable(rows: string[][]): string {
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim().length > 0));
  if (nonEmpty.length === 0) return "";

  const colCount = Math.max(...nonEmpty.map((r) => r.length), 1);
  const padRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, i) => escapeMdCell(r[i] ?? ""));

  const header = padRow(nonEmpty[0]);
  const separator = Array.from({ length: colCount }, () => "---");
  const body = nonEmpty.slice(1).map(padRow);

  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...body.map((r) => `| ${r.join(" | ")} |`),
  ];
  return lines.join("\n");
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
}

/**
 * Layout-aware PDF text/markdown extraction using pdfjs-dist coordinates & font sizes.
 * Used both as structured fallback for PDF -> MD and for clean line-preserving PDF -> TXT.
 */
export async function extractPdfStructured(
  srcPath: string,
  asMarkdown: boolean
): Promise<string> {
  const buf = await fsp.readFile(srcPath);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buf),
    useWorkerFetch: false,
    verbosity: 0,
  });
  const pdf = await loadingTask.promise;

  interface LineRecord {
    page: number;
    y: number;
    x: number;
    height: number;
    text: string;
    isBold: boolean;
  }

  const allLines: LineRecord[] = [];
  const heights: number[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const items: PositionedTextItem[] = [];

    for (const rawItem of content.items) {
      if (!("str" in rawItem)) continue;
      const str = rawItem.str;
      if (!str || !str.trim()) continue;
      const transform = rawItem.transform as number[];
      const x = transform[4] ?? 0;
      const y = transform[5] ?? 0;
      const h =
        Math.abs(rawItem.height || 0) ||
        Math.hypot(transform[0] ?? 0, transform[1] ?? 0) ||
        10;
      items.push({
        str,
        x,
        y,
        height: h,
        fontName: rawItem.fontName ?? "",
        hasEOL: Boolean(rawItem.hasEOL),
      });
      heights.push(Math.round(h * 2) / 2);
    }

    // Group items into visual lines by Y proximity
    const pageLines: Array<{
      y: number;
      x: number;
      height: number;
      parts: PositionedTextItem[];
    }> = [];

    for (const item of items) {
      const tolerance = Math.max(2.5, item.height * 0.4);
      let line = pageLines.find((l) => Math.abs(l.y - item.y) <= tolerance);
      if (!line) {
        line = { y: item.y, x: item.x, height: item.height, parts: [] };
        pageLines.push(line);
      }
      line.parts.push(item);
      if (item.x < line.x) line.x = item.x;
      if (item.height > line.height) line.height = item.height;
    }

    // Sort top-to-bottom (higher Y first in PDF coordinate space)
    pageLines.sort((a, b) => b.y - a.y);

    for (const line of pageLines) {
      line.parts.sort((a, b) => a.x - b.x);
      let text = "";
      let prevEndX: number | null = null;
      let boldChars = 0;
      let totalChars = 0;

      for (const part of line.parts) {
        const chunk = part.str.trim();
        if (!chunk) continue;
        if (prevEndX !== null) {
          const gap = part.x - prevEndX;
          if (gap > part.height * 0.15 && !text.endsWith(" ")) {
            text += " ";
          }
        }
        text += chunk;
        prevEndX = part.x + chunk.length * part.height * 0.48;
        totalChars += chunk.length;
        if (/bold|black|heavy|semibold/i.test(part.fontName)) {
          boldChars += chunk.length;
        }
      }

      const trimmed = text.trim();
      if (!trimmed) continue;
      allLines.push({
        page: p,
        y: line.y,
        x: line.x,
        height: line.height,
        text: trimmed,
        isBold: totalChars > 0 && boldChars / totalChars >= 0.65,
      });
    }
  }

  if (allLines.length === 0) return "";

  // Determine median body font height
  heights.sort((a, b) => a - b);
  const bodyHeight = heights[Math.floor(heights.length * 0.5)] || 10;

  const blocks: string[] = [];
  let paragraphBuf = "";
  let prevLine: LineRecord | null = null;

  const flushParagraph = () => {
    if (paragraphBuf.trim()) {
      blocks.push(paragraphBuf.trim());
      paragraphBuf = "";
    }
  };

  for (const line of allLines) {
    const pageChanged = prevLine !== null && prevLine.page !== line.page;
    const verticalGap =
      prevLine !== null && !pageChanged ? prevLine.y - line.y : 0;
    const isLargeGap = verticalGap > bodyHeight * 1.65;

    const isBullet = /^([•▪●◦‣\-–—*])\s+/.test(line.text);
    const isNumbered = /^\d+[.)]\s+/.test(line.text);
    const ratio = line.height / bodyHeight;
    const isHeading =
      asMarkdown &&
      !isBullet &&
      line.text.length <= 140 &&
      (ratio >= 1.28 || (ratio >= 1.12 && line.isBold));

    if (isHeading) {
      flushParagraph();
      const level = ratio >= 1.6 ? "#" : ratio >= 1.32 ? "##" : "###";
      blocks.push(`${level} ${line.text}`);
    } else if (isBullet || isNumbered) {
      flushParagraph();
      const cleanListLine = isBullet
        ? line.text.replace(/^([•▪●◦‣\-–—*])\s+/, "- ")
        : line.text.replace(/^(\d+)[.)]\s+/, "$1. ");
      blocks.push(cleanListLine);
    } else {
      if (pageChanged || isLargeGap) {
        flushParagraph();
      }
      if (!paragraphBuf) {
        paragraphBuf = line.text;
      } else if (paragraphBuf.endsWith("-") && !paragraphBuf.endsWith(" -")) {
        paragraphBuf = paragraphBuf.slice(0, -1) + line.text;
      } else {
        paragraphBuf += " " + line.text;
      }
    }

    prevLine = line;
  }

  flushParagraph();

  // Merge consecutive list lines with single newline, paragraphs with double newline
  const out: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const curr = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : "";
    const currIsList = /^(- |\d+\. )/.test(curr);
    const prevIsList = /^(- |\d+\. )/.test(prev);
    if (i > 0 && currIsList && prevIsList) {
      out[out.length - 1] += "\n" + curr;
    } else {
      out.push(curr);
    }
  }

  const joined = out.join("\n\n");
  return asMarkdown ? normalizeMarkdown(joined) : joined;
}

async function convertPdfToMarkdown(srcPath: string): Promise<string> {
  const buf = await fsp.readFile(srcPath);
  try {
    const md = await pdf2md(new Uint8Array(buf));
    if (md && md.trim().length > 0) {
      return normalizeMarkdown(md);
    }
  } catch {
    // Fall back to layout-aware pdfjs extractor below
  }

  const fallback = await extractPdfStructured(srcPath, true);
  return normalizeMarkdown(fallback);
}

async function convertDocxToMarkdown(srcPath: string): Promise<string> {
  const result = await mammoth.convertToHtml({ path: srcPath });
  const td = createTurndown();
  const md = td.turndown(result.value || "");
  return normalizeMarkdown(md);
}

async function convertHtmlToMarkdown(srcPath: string): Promise<string> {
  const rawHtml = await fsp.readFile(srcPath, "utf-8");
  const td = createTurndown();
  const md = td.turndown(rawHtml);
  return normalizeMarkdown(md);
}

async function convertXlsxToMarkdown(srcPath: string): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(srcPath);
  const sections: string[] = [];

  for (const ws of workbook.worksheets) {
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

    const table = rowsToMarkdownTable(rows);
    if (!table) continue;
    if (workbook.worksheets.length > 1) {
      sections.push(`## ${ws.name}\n\n${table}`);
    } else {
      sections.push(table);
    }
  }

  return normalizeMarkdown(sections.join("\n\n"));
}

async function convertJsonToMarkdown(srcPath: string, title: string): Promise<string> {
  const raw = await fsp.readFile(srcPath, "utf-8");
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every((item) => item !== null && typeof item === "object" && !Array.isArray(item))
    ) {
      const keySet = new Set<string>();
      for (const item of parsed as Array<Record<string, unknown>>) {
        for (const k of Object.keys(item)) keySet.add(k);
      }
      const headers = Array.from(keySet);
      const rows = [
        headers,
        ...(parsed as Array<Record<string, unknown>>).map((item) =>
          headers.map((k) => {
            const val = item[k];
            if (val === null || val === undefined) return "";
            return typeof val === "object" ? JSON.stringify(val) : String(val);
          })
        ),
      ];
      return normalizeMarkdown(`# ${title}\n\n${rowsToMarkdownTable(rows)}`);
    }
    return normalizeMarkdown(`# ${title}\n\n\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\``);
  } catch {
    return normalizeMarkdown(`# ${title}\n\n\`\`\`json\n${raw.trim()}\n\`\`\``);
  }
}

export async function convertDocumentToMarkdown(
  srcPath: string,
  srcExt: string,
  originalName: string,
  csvRows?: string[][]
): Promise<string> {
  const title = path.parse(originalName).name || "Documento";

  if (srcExt === "pdf") {
    return await convertPdfToMarkdown(srcPath);
  }
  if (srcExt === "docx") {
    return await convertDocxToMarkdown(srcPath);
  }
  if (srcExt === "html" || srcExt === "htm") {
    return await convertHtmlToMarkdown(srcPath);
  }
  if (srcExt === "xlsx") {
    return await convertXlsxToMarkdown(srcPath);
  }
  if (srcExt === "csv" && csvRows) {
    return normalizeMarkdown(rowsToMarkdownTable(csvRows));
  }
  if (srcExt === "json") {
    return await convertJsonToMarkdown(srcPath, title);
  }

  const rawText = await fsp.readFile(srcPath, "utf-8");
  return normalizeMarkdown(rawText);
}
