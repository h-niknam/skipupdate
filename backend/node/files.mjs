// Cloudflare R2's API (get, head, put, delete: what files.ts uses) on a folder. A file's content type comes from its
// name (an image's id is its hash with the extension, like 3cd1….png).
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";

const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

export class Folder {
  /** @param {string} root */
  constructor(root) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  /** The key's path, which must stay inside the folder. */
  path(key) {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error(`Bad file key: ${key}`);
    return path;
  }

  object(key, path) {
    const stats = statSync(path);
    return {
      key,
      size: stats.size,
      uploaded: stats.mtime,
      httpMetadata: { contentType: TYPES[extname(key).toLowerCase()] ?? "application/octet-stream" },
    };
  }

  async head(key) {
    const path = this.path(key);
    return existsSync(path) ? this.object(key, path) : null;
  }

  async get(key) {
    const path = this.path(key);
    if (!existsSync(path)) return null;
    const bytes = readFileSync(path);
    const body = new Blob([bytes]).stream();
    return { ...this.object(key, path), body, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  }

  async put(key, value) {
    const path = this.path(key);
    mkdirSync(dirname(path), { recursive: true });
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
    // Write, then rename: a file is either all there or not there.
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, bytes);
    renameSync(temporary, path);
    return this.object(key, path);
  }

  async delete(keys) {
    for (const key of Array.isArray(keys) ? keys : [keys]) rmSync(this.path(key), { force: true });
  }
}

