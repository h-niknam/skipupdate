// Files the Worker imports as bytes (wrangler.toml [[rules]], type "Data"): the Shop sample's images (demo.ts).
declare module "*.png" {
  const bytes: ArrayBuffer;
  export default bytes;
}
