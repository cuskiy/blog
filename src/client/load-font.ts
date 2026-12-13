import type { MediaFile, SoundFont } from "../lib/assets.ts";
import type { FontMessage } from "./cache.ts";

declare const __FONT_WORKER_URL__: string;
declare const __FONT_FILES__: Record<string, MediaFile>;
export type ReportLoad = (percent: number | undefined, saved?: boolean) => void;

export async function loadFont(font: SoundFont, signal: AbortSignal, report: ReportLoad): Promise<ArrayBuffer> {
  signal.throwIfAborted();
  const media = __FONT_FILES__[font];
  if (!media) throw new Error(`unknown SoundFont: ${font}`);
  const loader = new Worker(__FONT_WORKER_URL__);
  const result = Promise.withResolvers<ArrayBuffer>();
  // A bank switch cancels a partial download, but let a complete one finish
  // validation and storage so switching back does not start another download.
  const abort = (): void => {
    result.reject(new DOMException("SoundFont request cancelled", "AbortError"));
  };
  signal.addEventListener("abort", abort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function watch(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      result.reject(new Error("SoundFont worker stopped responding"));
    }, 120000);
  }
  try {
    watch();
    loader.onerror = (event) => {
      result.reject(new Error(event.message || "SoundFont worker failed"));
    };
    loader.onmessageerror = () => {
      result.reject(new Error("invalid SoundFont worker response"));
    };
    loader.onmessage = ({ data }: MessageEvent<FontMessage>) => {
      if (data.type === "error") {
        result.reject(new Error(data.message));
        return;
      }
      if (data.type === "ready") {
        if (!signal.aborted) report(undefined, data.saved);
        result.resolve(data.bytes);
        return;
      }
      watch();
      const percent = data.type === "progress" ? data.percent : undefined;
      if (percent === undefined || percent === 100) signal.removeEventListener("abort", abort);
      if (!signal.aborted) report(percent);
    };
    loader.postMessage(media);
    return await result.promise;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    loader.terminate();
  }
}
