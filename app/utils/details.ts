// What a report needs (plans/W26-error-handling.md W26.D3): ompi's version, the system, the
// error if there is one, and the log's last lines, put on the clipboard. Nothing is sent anywhere.
import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'

export interface LogFile { path: string, tail: string }

/** ompi's log file and its last 200 lines. */
export const logFile = (): Promise<LogFile> => invoke<LogFile>('ompi_log')

export async function copyDetails(error?: string): Promise<void> {
  const [version, log] = await Promise.all([getVersion().catch(() => 'unknown'), logFile().catch(() => undefined)])
  await writeText([
    `ompi ${version}`,
    navigator.userAgent,
    ...(error ? ['', error] : []),
    ...(log ? ['', `The last lines of ${log.path}:`, log.tail] : []),
  ].join('\n'))
}
