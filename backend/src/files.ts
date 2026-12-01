// Image files. An image's id is the hash of its file, so a file never changes, and apps that use the same picture
// share one file.
//
// Normal installs keep the files in R2 (the FILES bucket), under assets/<id>. The demo server has no bucket at all,
// so nothing on it can be billed: the Shop sample's three images are part of the Worker (the PNG rule in
// wrangler.toml), and they are the only images the demo takes (checkImageUpload in demo.ts).

import type { Env } from "./client.ts";
import bannerLight from "../../spec/fixtures/assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png";
import bannerDark from "../../spec/fixtures/assets/6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png";
import bannerNew from "../../spec/fixtures/assets/c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png";

/** The Shop sample's images by id, in the order the sample lists them (banner-1, banner-2, banner-3). */
export const SAMPLE_IMAGES = new Map<string, ArrayBuffer>([
  ["3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png", bannerLight],
  ["6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png", bannerDark],
  ["c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png", bannerNew],
]);

export type ImageFile = { body: ReadableStream | ArrayBuffer; contentType: string };

/** An image's file: from the bucket, else one of the sample's built-in ones. Null when the server has no such file. */
export async function getImage(env: Env, id: string): Promise<ImageFile | null> {
  const object = env.FILES ? await env.FILES.get(`assets/${id}`) : null;
  if (object) return { body: object.body, contentType: object.httpMetadata?.contentType ?? "application/octet-stream" };
  const sample = SAMPLE_IMAGES.get(id);
  // A copy, so a response can never use up the built-in one.
  return sample ? { body: sample.slice(0), contentType: "image/png" } : null;
}

/** The bytes of an image's file, or null. */
export async function imageBytes(env: Env, id: string): Promise<Uint8Array | null> {
  const file = await getImage(env, id);
  if (!file) return null;
  return new Uint8Array(file.body instanceof ArrayBuffer ? file.body : await new Response(file.body).arrayBuffer());
}

/** Keeps an image's file, unless the server has it already. */
export async function putImage(env: Env, id: string, bytes: Uint8Array | ArrayBuffer, contentType: string): Promise<void> {
  if (!env.FILES) {
    if (SAMPLE_IMAGES.has(id)) return; // built in
    throw new Error("This server has no files bucket (FILES), so it only has the Shop sample's images.");
  }
  if (!(await env.FILES.head(`assets/${id}`))) await env.FILES.put(`assets/${id}`, bytes, { httpMetadata: { contentType } });
}

/** Deletes the files of images that no app uses anymore. */
export async function deleteImages(env: Env, ids: string[]): Promise<void> {
  if (env.FILES && ids.length) await env.FILES.delete(ids.map((id) => `assets/${id}`));
}
