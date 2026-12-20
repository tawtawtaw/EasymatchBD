import * as FileSystem from "expo-file-system/legacy";
import { persistLocalMediaFile, withFileScheme, type PickedMediaFile } from "./media-capture";

export const PHOTO_CROP_MAX_DIMENSION = 1200;

export type PixelCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function coverScale(
  imageWidth: number,
  imageHeight: number,
  cropSize: number,
) {
  return Math.max(cropSize / imageWidth, cropSize / imageHeight);
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function clampOffset(
  offset: number,
  displayedSize: number,
  cropSize: number,
) {
  const min = Math.min(0, cropSize - displayedSize);
  return clamp(offset, min, 0);
}

export function pixelCropFromLayout(options: {
  imageWidth: number;
  imageHeight: number;
  cropSize: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}): PixelCrop {
  const scale = coverScale(options.imageWidth, options.imageHeight, options.cropSize) * options.zoom;
  const width = options.cropSize / scale;
  const height = options.cropSize / scale;
  const x = clamp(-options.offsetX / scale, 0, Math.max(0, options.imageWidth - width));
  const y = clamp(-options.offsetY / scale, 0, Math.max(0, options.imageHeight - height));
  return {
    x,
    y,
    width: Math.min(width, options.imageWidth - x),
    height: Math.min(height, options.imageHeight - y),
  };
}

export function cropHtml(options: {
  base64: string;
  mimeType: string;
  crop: PixelCrop;
}) {
  const longest = Math.max(options.crop.width, options.crop.height);
  const scale = longest > PHOTO_CROP_MAX_DIMENSION ? PHOTO_CROP_MAX_DIMENSION / longest : 1;
  const outWidth = Math.max(1, Math.round(options.crop.width * scale));
  const outHeight = Math.max(1, Math.round(options.crop.height * scale));

  return `<!DOCTYPE html>
<html>
  <body>
    <canvas id="c"></canvas>
    <script>
      const img = new Image();
      img.onload = function () {
        const canvas = document.getElementById("c");
        canvas.width = ${outWidth};
        canvas.height = ${outHeight};
        const ctx = canvas.getContext("2d");
        ctx.drawImage(
          img,
          ${options.crop.x},
          ${options.crop.y},
          ${options.crop.width},
          ${options.crop.height},
          0,
          0,
          ${outWidth},
          ${outHeight}
        );
        window.ReactNativeWebView.postMessage(canvas.toDataURL("image/jpeg", 0.92));
      };
      img.onerror = function () {
        window.ReactNativeWebView.postMessage("error");
      };
      img.src = "data:${options.mimeType};base64,${options.base64}";
    </script>
  </body>
</html>`;
}

export async function readPhotoBase64(uri: string) {
  return FileSystem.readAsStringAsync(withFileScheme(uri), {
    encoding: FileSystem.EncodingType.Base64,
  });
}

export async function writeCroppedPhotoFile(
  dataUrl: string,
  originalName: string,
): Promise<PickedMediaFile> {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const stagingRoot = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!stagingRoot) {
    throw new Error("Could not prepare the cropped photo.");
  }
  const baseName = originalName.replace(/\.[^.]+$/, "") || "photo";
  const destination = `${stagingRoot}crop-${Date.now()}-${baseName}.jpg`;
  await FileSystem.writeAsStringAsync(destination, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return persistLocalMediaFile({
    uri: destination,
    name: `${baseName}.jpg`,
    type: "image/jpeg",
  });
}
