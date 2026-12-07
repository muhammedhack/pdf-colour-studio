import { PDFDocument, degrees } from 'pdf-lib';

function toFreshArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function imageFileToPngBytes(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Could not convert image for PDF page insertion.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode image as PNG.'));
    }, 'image/png');
  });

  canvas.width = 0;
  canvas.height = 0;
  return new Uint8Array(await pngBlob.arrayBuffer());
}

function resolveImagePageSize(imgWidth: number, imgHeight: number): [number, number] {
  // Fit nicely to standard ~A4/Letter scale (595pt width for portrait, 842pt for landscape)
  const targetLongEdge = 841.89;
  const maxDim = Math.max(1, imgWidth, imgHeight);
  const scale = targetLongEdge / maxDim;
  return [
    Math.max(72, Math.round(imgWidth * scale * 100) / 100),
    Math.max(72, Math.round(imgHeight * scale * 100) / 100),
  ];
}

/**
 * Inserts a new blank page right after `afterPageNum` (0 inserts at beginning),
 * matching the visual dimensions and orientation of the reference page.
 */
export async function insertBlankPage(
  arrayBuffer: ArrayBuffer,
  afterPageNum: number
): Promise<{ arrayBuffer: ArrayBuffer; insertedPageNum: number }> {
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  const insertIndex = Math.max(0, Math.min(pageCount, afterPageNum));

  let width = 595.28;
  let height = 841.89;

  if (pageCount > 0) {
    const refIdx = Math.max(0, Math.min(pageCount - 1, afterPageNum - 1));
    const refPage = pdfDoc.getPage(refIdx);
    const size = refPage.getSize();
    const angle = ((refPage.getRotation().angle % 360) + 360) % 360;
    if (angle === 90 || angle === 270) {
      width = size.height;
      height = size.width;
    } else {
      width = size.width;
      height = size.height;
    }
  }

  pdfDoc.insertPage(insertIndex, [width, height]);
  const saved = await pdfDoc.save({ useObjectStreams: false });
  return {
    arrayBuffer: toFreshArrayBuffer(saved),
    insertedPageNum: insertIndex + 1,
  };
}

/**
 * Inserts all pages from selected PDF files or image files (PNG/JPG/WebP)
 * right after `afterPageNum`.
 */
export async function insertFilesAsPages(
  arrayBuffer: ArrayBuffer,
  files: File[],
  afterPageNum: number
): Promise<{ arrayBuffer: ArrayBuffer; insertedCount: number; firstInsertedPageNum: number }> {
  if (!files || files.length === 0) {
    throw new Error('No files were selected to insert.');
  }

  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  let insertIndex = Math.max(0, Math.min(pageCount, afterPageNum));
  const firstInsertedPageNum = insertIndex + 1;
  let insertedCount = 0;

  for (const file of files) {
    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');

    if (isPdf) {
      const donorBytes = await file.arrayBuffer();
      const donorDoc = await PDFDocument.load(donorBytes, { ignoreEncryption: true });
      const donorIndices = donorDoc.getPageIndices();
      if (donorIndices.length === 0) continue;

      const copiedPages = await pdfDoc.copyPages(donorDoc, donorIndices);
      for (const copied of copiedPages) {
        pdfDoc.insertPage(insertIndex, copied);
        insertIndex += 1;
        insertedCount += 1;
      }
      continue;
    }

    const isImage =
      file.type.startsWith('image/') ||
      /\.(png|jpe?g|webp|bmp|gif)$/i.test(lowerName);

    if (!isImage) {
      throw new Error(`Unsupported file "${file.name}". Please choose PDF or image (PNG, JPG, WebP) files.`);
    }

    const rawBytes = new Uint8Array(await file.arrayBuffer());
    let embeddedImg;

    if (file.type === 'image/jpeg' || /\.jpe?g$/i.test(lowerName)) {
      try {
        embeddedImg = await pdfDoc.embedJpg(rawBytes);
      } catch {
        const pngFallback = await imageFileToPngBytes(file);
        embeddedImg = await pdfDoc.embedPng(pngFallback);
      }
    } else if (file.type === 'image/png' || lowerName.endsWith('.png')) {
      try {
        embeddedImg = await pdfDoc.embedPng(rawBytes);
      } catch {
        const pngFallback = await imageFileToPngBytes(file);
        embeddedImg = await pdfDoc.embedPng(pngFallback);
      }
    } else {
      const pngBytes = await imageFileToPngBytes(file);
      embeddedImg = await pdfDoc.embedPng(pngBytes);
    }

    const [pageW, pageH] = resolveImagePageSize(embeddedImg.width, embeddedImg.height);
    const newPage = pdfDoc.insertPage(insertIndex, [pageW, pageH]);
    newPage.drawImage(embeddedImg, {
      x: 0,
      y: 0,
      width: pageW,
      height: pageH,
    });
    insertIndex += 1;
    insertedCount += 1;
  }

  if (insertedCount === 0) {
    throw new Error('No pages were found in the selected file(s).');
  }

  const saved = await pdfDoc.save({ useObjectStreams: false });
  return {
    arrayBuffer: toFreshArrayBuffer(saved),
    insertedCount,
    firstInsertedPageNum,
  };
}

/**
 * Deletes the specified 1-based page number from the PDF.
 */
export async function deletePdfPage(
  arrayBuffer: ArrayBuffer,
  pageNum: number
): Promise<{ arrayBuffer: ArrayBuffer; nextPageNum: number }> {
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();

  if (pageCount <= 1) {
    throw new Error('Cannot delete the only remaining page in the PDF.');
  }
  if (pageNum < 1 || pageNum > pageCount) {
    throw new Error(`Invalid page number ${pageNum}.`);
  }

  pdfDoc.removePage(pageNum - 1);
  const saved = await pdfDoc.save({ useObjectStreams: false });
  return {
    arrayBuffer: toFreshArrayBuffer(saved),
    nextPageNum: Math.min(pageNum, pageCount - 1),
  };
}

/**
 * Duplicates the specified 1-based page right after itself.
 */
export async function duplicatePdfPage(
  arrayBuffer: ArrayBuffer,
  pageNum: number
): Promise<{ arrayBuffer: ArrayBuffer; duplicatedPageNum: number }> {
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  if (pageNum < 1 || pageNum > pageCount) {
    throw new Error(`Invalid page number ${pageNum}.`);
  }

  const [copied] = await pdfDoc.copyPages(pdfDoc, [pageNum - 1]);
  pdfDoc.insertPage(pageNum, copied);
  const saved = await pdfDoc.save({ useObjectStreams: false });
  return {
    arrayBuffer: toFreshArrayBuffer(saved),
    duplicatedPageNum: pageNum + 1,
  };
}

/**
 * Moves a page from `fromPageNum` to `toPageNum` (1-based).
 */
export async function movePdfPage(
  arrayBuffer: ArrayBuffer,
  fromPageNum: number,
  toPageNum: number
): Promise<{ arrayBuffer: ArrayBuffer; movedPageNum: number }> {
  const srcDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pageCount = srcDoc.getPageCount();

  if (
    fromPageNum < 1 ||
    fromPageNum > pageCount ||
    toPageNum < 1 ||
    toPageNum > pageCount ||
    fromPageNum === toPageNum
  ) {
    return { arrayBuffer, movedPageNum: fromPageNum };
  }

  const order = Array.from({ length: pageCount }, (_, i) => i);
  const [movedIdx] = order.splice(fromPageNum - 1, 1);
  order.splice(toPageNum - 1, 0, movedIdx);

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, order);
  for (const page of copied) {
    outDoc.addPage(page);
  }

  const saved = await outDoc.save({ useObjectStreams: false });
  return {
    arrayBuffer: toFreshArrayBuffer(saved),
    movedPageNum: toPageNum,
  };
}

/**
 * Rotates the specified 1-based page clockwise by `deltaDegrees` (default 90°).
 */
export async function rotatePdfPage(
  arrayBuffer: ArrayBuffer,
  pageNum: number,
  deltaDegrees: number = 90
): Promise<{ arrayBuffer: ArrayBuffer }> {
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  if (pageNum < 1 || pageNum > pageCount) {
    throw new Error(`Invalid page number ${pageNum}.`);
  }

  const page = pdfDoc.getPage(pageNum - 1);
  const currentAngle = page.getRotation().angle;
  const nextAngle = (((currentAngle + deltaDegrees) % 360) + 360) % 360;
  page.setRotation(degrees(nextAngle));

  const saved = await pdfDoc.save({ useObjectStreams: false });
  return {
    arrayBuffer: toFreshArrayBuffer(saved),
  };
}
