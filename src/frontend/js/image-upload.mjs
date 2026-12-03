/**
 * Pipeline nativo de alta qualidade para importacao de imagens de produtos/catalogos.
 * - Corrige orientacao EXIF de fotos de celular (iPhone/Android) via createImageBitmap.
 * - Evita recompressao destrutiva quando a foto ja esta em formato/dimensao ideal.
 * - Redimensiona fotos muito grandes de camera progressivamente com imageSmoothingQuality='high'
 *   ate 1600px no maior lado (qualidade Retina/2x) exportando em WebP 0.92 (fallback JPEG 0.92).
 * - Detecta fotos de baixa resolucao (< 500px) para avisar o administrador.
 */

const MAX_EDGE_PX = 1600;
const SOFT_MAX_BYTES = 4.5 * 1024 * 1024;
const LOW_RES_THRESHOLD_PX = 500;
const ALLOWED_PASSTHROUGH_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function replaceExt(name, newExt) {
  const clean = String(name || 'produto').replace(/\.[^/.]+$/, '');
  return `${clean}.${newExt}`;
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      return await createImageBitmap(file);
    }
  }

  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Nao foi possivel decodificar a imagem selecionada.'));
    };
    img.src = url;
  });
}

function drawProgressiveHighQuality(source, targetWidth, targetHeight) {
  let curW = source.width;
  let curH = source.height;
  let current = source;

  // Reducao progressiva em passos de no maximo 50% evita serrilhado e preserva nitidez das velas
  while (curW * 0.5 > targetWidth && curH * 0.5 > targetHeight) {
    const nextW = Math.max(targetWidth, Math.round(curW * 0.5));
    const nextH = Math.max(targetHeight, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(current, 0, 0, nextW, nextH);
    current = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetWidth;
  outCanvas.height = targetHeight;
  const outCtx = outCanvas.getContext('2d');
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(current, 0, 0, targetWidth, targetHeight);
  return outCanvas;
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Prepara o arquivo de imagem para upload com maxima nitidez dentro do limite de 5 MB.
 * @param {File} file
 * @returns {Promise<{ file: File, width: number, height: number, wasOptimized: boolean, lowResWarning: boolean, summary: string }>}
 */
export async function prepareHighQualityUpload(file) {
  if (!file) {
    throw new Error('Nenhum arquivo de imagem selecionado.');
  }

  // Fallback seguro em ambientes sem DOM/Canvas
  if (typeof document === 'undefined') {
    return {
      file,
      width: 0,
      height: 0,
      wasOptimized: false,
      lowResWarning: false,
      summary: `${file.name || 'imagem'} (${Math.round((file.size || 0) / 1024)} KB)`,
    };
  }

  let bitmap = null;
  try {
    bitmap = await decodeImage(file);
    const origW = bitmap.width || 0;
    const origH = bitmap.height || 0;
    const maxDim = Math.max(origW, origH);
    const lowResWarning = maxDim > 0 && maxDim < LOW_RES_THRESHOLD_PX;

    const alreadySupported = ALLOWED_PASSTHROUGH_TYPES.has(file.type);
    const withinDimensions = maxDim > 0 && maxDim <= MAX_EDGE_PX;
    const withinBytes = file.size <= SOFT_MAX_BYTES;

    // Se ja estiver dentro da resolucao e tamanho ideais, evita recompressao destrutiva
    // (exceto JPEG de camera que pode precisar de normalizacao EXIF apenas se for muito grande)
    if (alreadySupported && withinDimensions && withinBytes && file.type !== 'image/jpeg') {
      return {
        file,
        width: origW,
        height: origH,
        wasOptimized: false,
        lowResWarning,
        summary: `${origW}x${origH}px original (${Math.round(file.size / 1024)} KB)`,
      };
    }

    const scale = maxDim > MAX_EDGE_PX ? MAX_EDGE_PX / maxDim : 1;
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    // Se for JPEG ja dentro de 1600px e < 4.5MB, ainda mantemos original se nao for grande demais
    if (file.type === 'image/jpeg' && scale === 1 && file.size <= 2.5 * 1024 * 1024) {
      return {
        file,
        width: origW,
        height: origH,
        wasOptimized: false,
        lowResWarning,
        summary: `${origW}x${origH}px original (${Math.round(file.size / 1024)} KB)`,
      };
    }

    const canvas = drawProgressiveHighQuality(bitmap, targetW, targetH);

    // Tenta WebP alta qualidade (0.92); se navegador nao suportar WebP ou ficar maior, tenta JPEG 0.92
    let blob = await canvasToBlob(canvas, 'image/webp', 0.92);
    let outMime = 'image/webp';
    let outExt = 'webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
      outMime = 'image/jpeg';
      outExt = 'jpg';
    }

    // Se ainda exceder 4.5MB (caso raro), reduz levemente a qualidade preservando resolucao
    if (blob && blob.size > SOFT_MAX_BYTES) {
      blob = await canvasToBlob(canvas, outMime, 0.86);
    }

    if (!blob) {
      return {
        file,
        width: origW,
        height: origH,
        wasOptimized: false,
        lowResWarning,
        summary: `${origW}x${origH}px (${Math.round(file.size / 1024)} KB)`,
      };
    }

    const optimizedFile = new File([blob], replaceExt(file.name, outExt), {
      type: outMime,
      lastModified: Date.now(),
    });

    return {
      file: optimizedFile,
      width: targetW,
      height: targetH,
      wasOptimized: true,
      lowResWarning,
      summary: `${targetW}x${targetH}px alta nitidez (${Math.round(optimizedFile.size / 1024)} KB)`,
    };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}
