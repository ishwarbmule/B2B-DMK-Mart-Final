/**
 * Image URL helper — right-sizes every remote image for its slot on the card.
 *
 * Product/brand photos live on Cloudinary, which ships 1–2 MP originals;
 * rendering hundreds of those on a phone is what made the homepage slow and
 * could kill the app on low-RAM devices. `cdn()` injects Cloudinary's
 * transformation segment so the phone downloads a small web-optimised copy
 * (`w_480,q_auto,f_auto`) instead. Non-Cloudinary URLs pass through unchanged,
 * and SVGs are reported as empty (React Native's Image cannot rasterise SVG)
 * so callers fall back to the branded placeholder tile.
 */
const SVG_RE = /\.svg(\?|$)/i;

export function cdn(uri: string | null | undefined, width: number): string {
  if (!uri) return "";
  if (SVG_RE.test(uri)) return "";
  const m = uri.match(/^(https?:\/\/res\.cloudinary\.com\/[^/]+)\/(image|video)\/upload\/(.+)$/);
  if (!m) return uri;
  const [, host, kind, tail] = m;
  // skip if the URL already carries a width transform — never double-apply
  if (/(^|,)w_\d+/.test(tail.split("/")[0])) return uri;
  return `${host}/${kind}/upload/w_${width},q_auto,f_auto/${tail}`;
}

/** true when the card should show the placeholder tile instead of an image */
export const isBlankImage = (uri: string | null | undefined) => !cdn(uri, 480);
