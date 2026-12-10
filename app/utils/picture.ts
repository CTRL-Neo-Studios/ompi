// An image as pixels (plans/W14-artifacts.md §3.5): an SVG saved as a PNG, a picture copied to
// the clipboard. Drawn through an <img>, so an SVG's scripts never run and it loads nothing.
import { Image as Pixels } from '@tauri-apps/api/image'
import { writeImage } from '@tauri-apps/plugin-clipboard-manager'

/** `src` drawn at `scale` times its own size. An SVG with no size of its own gets the browser's
 *  default box, 300 by 150. */
export async function rasterize(src: string, scale = 1): Promise<HTMLCanvasElement> {
  const img = new Image()
  img.src = src
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((img.naturalWidth || 300) * scale)
  canvas.height = Math.round((img.naturalHeight || 150) * scale)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** A canvas as a PNG, in base64. A canvas past the webview's size limit draws nothing. */
export function pngBase64(canvas: HTMLCanvasElement): string {
  const head = 'data:image/png;base64,'
  const url = canvas.toDataURL('image/png')
  if (!url.startsWith(head) || url.length === head.length) throw new Error(`A picture of ${canvas.width} × ${canvas.height} px is too large to draw.`)
  return url.slice(head.length)
}

/** Put the picture at `src` on the clipboard, at its own size. */
export async function copyPicture(src: string): Promise<void> {
  const canvas = await rasterize(src)
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  const pixels = await Pixels.new(new Uint8Array(data.buffer), canvas.width, canvas.height)
  try {
    await writeImage(pixels)
  }
  finally {
    await pixels.close()
  }
}
