import { readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";

import { hasErrorCode } from "./lib/fs.ts";

const htmlType = "text/html; charset=utf-8";
const textType = "text/plain; charset=utf-8";

const mimeTypes: Readonly<Record<string, string>> = {
  ".html": htmlType,
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".xml": "application/atom+xml; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mid": "audio/midi",
  ".wasm": "application/wasm",
  ".gz": "application/gzip",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".json": "application/json",
  ".txt": textType,
  ".webmanifest": "application/manifest+json",
};

function requestTarget(target: string | undefined): { url: URL; path: string } | undefined {
  if (!target?.startsWith("/") || target.startsWith("//") || /[\\#\s]/u.test(target)) {
    return undefined;
  }
  try {
    const url = new URL(target, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    return path.includes("\0") || path.includes("\\") || path.startsWith("//") ? undefined : { url, path };
  } catch {
    // A malformed request target is a client error rather than a server failure.
    return undefined;
  }
}

async function fileIn(root: string, path: string): Promise<string | undefined> {
  const prefix = `${root}${sep}`;
  const file = resolve(root, `.${path}`);
  if (!file.startsWith(prefix)) {
    return undefined;
  }
  try {
    const actual = await realpath(file);
    return actual.startsWith(prefix) && (await stat(actual)).isFile() ? actual : undefined;
  } catch (error) {
    if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ENOTDIR")) {
      return undefined;
    }
    throw error;
  }
}

function send(response: ServerResponse, status: number, type: string, body: Buffer | string): void {
  response.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body) });
  response.end(body);
}

export async function createPreviewServer(directory: string): Promise<Server> {
  const root = await realpath(directory);
  const fallback = await fileIn(root, "/404.html");
  if (fallback === undefined) {
    throw new Error(`${join(root, "404.html")}: missing published error page`);
  }
  const missingPage = await readFile(fallback);

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { allow: "GET, HEAD" });
      response.end();
      return;
    }
    const target = requestTarget(request.url);
    if (target === undefined) {
      send(response, 400, textType, "Bad request\n");
      return;
    }

    const { path, url } = target;
    const requestedFile = path.endsWith("/") ? `${path}index.html` : path;
    const file = await fileIn(root, requestedFile);
    if (file !== undefined) {
      send(response, 200, mimeTypes[extname(requestedFile)] ?? "application/octet-stream", await readFile(file));
    } else if (
      !path.endsWith("/") &&
      extname(path) === "" &&
      (await fileIn(root, `${path}/index.html`)) !== undefined
    ) {
      response.writeHead(301, { location: `${url.pathname}/${url.search}` });
      response.end();
    } else {
      send(response, 404, htmlType, missingPage);
    }
  }

  return createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      console.error(error);
      if (response.headersSent) {
        response.destroy();
      } else {
        send(response, 500, textType, "Internal server error\n");
      }
    });
  });
}

export async function serve(directory: string, port: number): Promise<void> {
  const server = await createPreviewServer(directory);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  }).catch((error: unknown) => {
    if (hasErrorCode(error, "EADDRINUSE")) {
      throw new Error(`port ${port} is already in use; stop the other server first`, { cause: error });
    }
    throw error;
  });
  console.log(`serving ${directory} at http://localhost:${port}/`);
}
