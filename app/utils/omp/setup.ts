/** How far omp's download is. `done` once every byte is here, while the installer checks them;
 *  without a total only what arrived is known. */
export function downloaded(got: number, total?: number | null): { text: string, percent?: number, done: boolean } {
  const mb = (n: number) => Math.round(n / 1e6)
  if (!total) return { text: got ? `${mb(got)} MB` : '', done: false }
  return { text: `${mb(Math.min(got, total))} of ${mb(total)} MB`, percent: Math.min(100, Math.floor(got / total * 100)), done: got >= total }
}
