// Client-side image preprocessing: validates raster format, downscales to a sensible size,
// and strips EXIF/metadata by redrawing onto an HTML canvas.

import { ALLOWED_IMAGE_MIMES, MAX_IMAGE_BYTES, type AllowedImageMime } from "./vision";

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.85;

export interface ProcessedImage {
  dataUrl: string;
  mime: AllowedImageMime;
  width: number;
  height: number;
  name: string;
}

export function isAllowedImageFile(file: File): boolean {
  if ((ALLOWED_IMAGE_MIMES as readonly string[]).includes(file.type)) return true;
  return /\.(jpe?g|png|webp|gif)$/i.test(file.name);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read the image file."));
    img.src = url;
  });
}

/**
 * Downscales an attached image to at most 1280px on its longest edge and strips all metadata
 * by redrawing it onto a fresh canvas. Animated GIFs become a still frame.
 */
export async function preprocessChatImage(file: File): Promise<ProcessedImage> {
  if (!isAllowedImageFile(file)) {
    throw new Error("Unsupported image format. Please choose a JPEG, PNG, WebP or GIF image.");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("Image file is too large (max 25 MB before resizing).");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) throw new Error("Could not read image dimensions.");

    const scale = Math.min(1, MAX_DIMENSION / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");
    ctx.drawImage(img, 0, 0, width, height);

    // Keep PNG for PNGs (preserves crisp text/screenshots/transparency), otherwise encode JPEG.
    const preferPng = file.type === "image/png";
    let mime: AllowedImageMime = preferPng ? "image/png" : "image/jpeg";
    let dataUrl = preferPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", JPEG_QUALITY);

    // If PNG is huge (e.g., a large screenshot), fall back to JPEG to keep upload and vision fast.
    if (preferPng && dataUrl.length > 3 * 1024 * 1024) {
      mime = "image/jpeg";
      dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    }

    const approxBytes = Math.floor((dataUrl.length * 3) / 4);
    if (approxBytes > MAX_IMAGE_BYTES) {
      mime = "image/jpeg";
      dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    }

    return { dataUrl, mime, width, height, name: file.name || "image.jpg" };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
