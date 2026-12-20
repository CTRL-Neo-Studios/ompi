/** The page runs on Windows: its web view says so in the user agent (WebView2's has `Windows NT`). */
export const isWindows = typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')

/** What the system calls its file manager, for "Show in …" (plans/W27-windows.md §3.7). */
export const fileManager = isWindows ? 'File Explorer' : typeof navigator !== 'undefined' && navigator.userAgent.includes('Linux') ? 'File Manager' : 'Finder'
