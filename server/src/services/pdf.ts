// PDFs: primero se intenta sacar el texto; si el PDF es un escaneo sin texto, se
// renderiza la primera página a PNG para mandarla al modelo como imagen.
//
// pdfjs-dist y @napi-rs/canvas se cargan solo cuando llega un PDF: las fotos no
// pagan el costo de inicializar el motor de PDF.

import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PDFJS_DIR = path.dirname(require.resolve("pdfjs-dist/package.json")).replaceAll("\\", "/");
const MAX_TEXT_PAGES = 5;
const MIN_TEXT = 80;

export type PdfContent = {
  text: string;
  image: { bytes: Buffer; contentType: "image/png" } | null;
};

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfjs: PdfJs | null = null;
let globalsReady = false;

async function loadPdfJs(): Promise<PdfJs> {
  if (pdfjs) return pdfjs;
  const [module, canvas] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("@napi-rs/canvas"),
  ]);
  if (!globalsReady) {
    // PDF.js espera estos objetos del navegador; @napi-rs/canvas los implementa.
    globalThis.DOMMatrix = canvas.DOMMatrix as unknown as typeof DOMMatrix;
    globalThis.ImageData = canvas.ImageData as unknown as typeof ImageData;
    globalThis.Path2D = canvas.Path2D as unknown as typeof Path2D;
    globalsReady = true;
  }
  pdfjs = module;
  return module;
}

/**
 * El texto del PDF y, si no alcanza, la primera página como PNG. Los PDFs de varias
 * páginas se leen hasta `MAX_TEXT_PAGES`; para escaneos se usa solo la primera.
 */
export async function readPdf(bytes: Uint8Array): Promise<PdfContent> {
  const module = await loadPdfJs();
  const loading = module.getDocument({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
    disableFontFace: true,
    standardFontDataUrl: `${PDFJS_DIR}/standard_fonts/`,
    cMapUrl: `${PDFJS_DIR}/cmaps/`,
    cMapPacked: true,
  });
  const doc = await loading.promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_TEXT_PAGES); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
      page.cleanup();
    }
    const text = pages.join("\n").replace(/\s+/g, " ").trim().slice(0, 50_000);
    if (text.length >= MIN_TEXT) return { text, image: null };

    // Sin texto suficiente: es un escaneo. La primera página, a PNG, con un límite
    // de tamaño para que un PDF con una página enorme no agote la memoria.
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 2_000 / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext("2d");
    await page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: context as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    const image = canvas.toBuffer("image/png");
    page.cleanup();
    return { text: "", image: { bytes: image, contentType: "image/png" } };
  } finally {
    // En pdfjs 6 la limpieza va en la tarea de carga, no en el documento.
    await loading.destroy();
  }
}
