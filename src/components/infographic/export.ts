import { domToBlob } from "modern-screenshot";

export type ImageType = "image/png" | "image/jpeg";

/**
 * Draws the infographic node into an image in the browser, which shapes and embeds the web fonts
 * the page loaded. `scale` 2 doubles the pixels for crisp prints and retina screens.
 */
export async function renderImage(node: HTMLElement, options: { width: number; height: number; scale: number; type: ImageType; background: string }) {
  await document.fonts.ready;
  return domToBlob(node, {
    width: options.width,
    height: options.height,
    scale: options.scale,
    type: options.type,
    quality: 0.92,
    backgroundColor: options.background,
    // The preview scales the node down; the image is drawn at its own size.
    style: { transform: "none", margin: "0" },
  });
}

export function fileName(title: string, format: string, type: ImageType, organization = "Gathered Type") {
  const slugify = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  const slug = slugify(title) || "infographic";
  return `${slugify(organization) || "insights"}-${slug}-${format}.${type === "image/png" ? "png" : "jpg"}`;
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const canCopyImage = () => typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";

/** Copies a PNG. The promise goes into the ClipboardItem so Safari keeps the click's permission while it renders. */
export function copyImage(blob: Promise<Blob>) {
  return navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

/** True where the system share sheet accepts image files, mostly phones. */
export function canShareFiles() {
  if (typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [new File([new Blob()], "test.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

export function shareImage(blob: Blob, name: string, title: string) {
  return navigator.share({ files: [new File([blob], name, { type: blob.type })], title });
}
