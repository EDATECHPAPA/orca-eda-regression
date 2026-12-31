import { open, type FileHandle } from 'node:fs/promises'

export const DEFAULT_MAX_LOG_BYTES = 500_000
export const DEFAULT_HEAD_BYTES = 64_000
export const DEFAULT_MAX_LOG_CHARS = 500_000
export const DEFAULT_HEAD_CHARS = 64_000
export const SUPPORTED_LOG_EXT = /\.(?:log|rpt|qor|sta|timing)$/i

export type BoundedReadResult = {
  text: string
  truncated: boolean
  totalBytes: number
  readBytes: number
  omittedBytes: number
}

export type TruncatedTextResult = {
  text: string
  truncated: boolean
  totalChars: number
  omittedChars: number
}

async function readExact(handle: FileHandle, buffer: Buffer, position: number): Promise<number> {
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, position + offset)
    if (bytesRead === 0) break
    offset += bytesRead
  }
  return offset
}

function stripIncompleteTrailingUtf8(buf: Buffer): Buffer {
  if (buf.length === 0) return buf
  let end = buf.length
  let cont = 0
  while (end > 0 && cont < 4 && (buf[end - 1] & 0xc0) === 0x80) {
    end--
    cont++
  }
  if (end === 0) return buf.subarray(0, 0)
  const lead = buf[end - 1]
  let expected = 1
  if ((lead & 0x80) === 0) expected = 1
  else if ((lead & 0xe0) === 0xc0) expected = 2
  else if ((lead & 0xf0) === 0xe0) expected = 3
  else if ((lead & 0xf8) === 0xf0) expected = 4
  else return buf.subarray(0, end - 1)
  const actual = buf.length - (end - 1)
  return actual < expected ? buf.subarray(0, end - 1) : buf
}

function stripLeadingUtf8Continuation(buf: Buffer): Buffer {
  let start = 0
  while (start < buf.length && start < 4 && (buf[start] & 0xc0) === 0x80) {
    start++
  }
  return start > 0 ? buf.subarray(start) : buf
}

function trimHeadToLineBoundary(head: string): string {
  const lastNewline = head.lastIndexOf('\n')
  if (lastNewline >= Math.floor(head.length / 2)) {
    return head.slice(0, lastNewline)
  }
  return head
}

function trimTailToLineBoundary(tail: string): string {
  const firstNewline = tail.indexOf('\n')
  if (firstNewline >= 0 && firstNewline <= Math.floor(tail.length / 2)) {
    return tail.slice(firstNewline + 1)
  }
  return tail
}

/**
 * Safely bound an in-memory log string using head+tail sampling so both
 * startup headers/compile diagnostics and end-of-run summaries are preserved.
 */
export function truncateLogText(
  text: string,
  options?: { maxChars?: number; headChars?: number }
): TruncatedTextResult {
  const maxChars = Math.max(256, options?.maxChars ?? DEFAULT_MAX_LOG_CHARS)
  const totalChars = text.length
  if (totalChars <= maxChars) {
    return { text, truncated: false, totalChars, omittedChars: 0 }
  }
  const requestedHead = options?.headChars ?? DEFAULT_HEAD_CHARS
  const headLen = Math.min(Math.max(0, requestedHead), Math.floor(maxChars / 2))
  const tailLen = Math.max(0, maxChars - headLen)
  const head = headLen > 0 ? trimHeadToLineBoundary(text.slice(0, headLen)) : ''
  const tail = tailLen > 0 ? trimTailToLineBoundary(text.slice(totalChars - tailLen)) : ''
  const omittedChars = Math.max(0, totalChars - head.length - tail.length)
  const marker = `[orca-eda-regression: truncated ${omittedChars} chars from middle of log]`
  const combined = head ? `${head}\n${marker}\n${tail}` : `${marker}\n${tail}`
  return { text: combined, truncated: true, totalChars, omittedChars }
}

/**
 * Safely read a log file in O(maxBytes) memory. Files exceeding maxBytes are
 * read via bounded head+tail seeks without loading the full file into RAM.
 */
export async function readBoundedLogFile(
  filePath: string,
  options?: { maxBytes?: number; headBytes?: number }
): Promise<BoundedReadResult> {
  const maxBytes = Math.max(256, options?.maxBytes ?? DEFAULT_MAX_LOG_BYTES)
  const requestedHead = options?.headBytes ?? DEFAULT_HEAD_BYTES
  const handle = await open(filePath, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile()) {
      throw new Error('Target path is not a regular file.')
    }
    const totalBytes = info.size
    if (totalBytes === 0) {
      return { text: '', truncated: false, totalBytes: 0, readBytes: 0, omittedBytes: 0 }
    }
    if (totalBytes <= maxBytes) {
      const buf = Buffer.allocUnsafe(totalBytes)
      const readBytes = await readExact(handle, buf, 0)
      return {
        text: buf.subarray(0, readBytes).toString('utf8') + (readBytes < totalBytes ? '\n[orca-eda-regression: truncated due to short read]' : ''),
        truncated: readBytes < totalBytes,
        totalBytes,
        readBytes,
        omittedBytes: totalBytes - readBytes
      }
    }

    const headLen = Math.min(Math.max(0, requestedHead), Math.floor(maxBytes / 2))
    const tailLen = Math.max(0, maxBytes - headLen)
    const headBuf = Buffer.allocUnsafe(headLen)
    const tailBuf = Buffer.allocUnsafe(tailLen)
    const headRead = headLen > 0 ? await readExact(handle, headBuf, 0) : 0
    const tailPos = Math.max(0, totalBytes - tailLen)
    const tailRead = tailLen > 0 ? await readExact(handle, tailBuf, tailPos) : 0

    // Scan the entire file with bounded memory, including bytes trimmed at line boundaries.
    // Retain an overlap so signatures split between chunks are still detected.
    const chunk = Buffer.allocUnsafe(64 * 1024)
    let position = 0, overlap = '', middleFailure = false, scanComplete = true
    const signature = /(?:\b(?:Error|Fatal)-\[|%{1}(?:Error|Fatal)(?:-|\s*:)|\*[EF],[A-Z0-9_]+|\bUVM_(?:ERROR|FATAL)\b(?!\s*:\s*0\b)|(?:^|\n)\s*#?\s*\*\*\s*(?:Error|Fatal):|\b(?:test|simulation|regression|verification|run)\s*(?:status\s*[:=]\s*|result\s*[:=]\s*|[:=]\s*)?fail(?:ed|ure)?\b|\bTEST_FAIL(?:ED)?\b|\bassertion\s+failed\b|(?:^|\n)\s*(?:error|fatal|fail(?:ed|ure)?)\s*:|\b(?:convergence\s+(?:failure|failed)|failed\s+to\s+converge|singular\s+matrix)\b)/i
    while (position < totalBytes) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, totalBytes - position), position)
      if (!bytesRead) { scanComplete = false; break }
      const part = overlap + chunk.subarray(0, bytesRead).toString('utf8')
      if (signature.test(part)) middleFailure = true
      overlap = part.slice(-1024)
      position += bytesRead
    }

    const headText = headRead > 0
      ? trimHeadToLineBoundary(stripIncompleteTrailingUtf8(headBuf.subarray(0, headRead)).toString('utf8'))
      : ''
    const tailText = tailRead > 0
      ? trimTailToLineBoundary(stripLeadingUtf8Continuation(tailBuf.subarray(0, tailRead)).toString('utf8'))
      : ''
    const readBytes = headRead + tailRead
    const omittedBytes = Math.max(0, totalBytes - readBytes)
    const marker = `[orca-eda-regression: truncated ${omittedBytes} bytes from middle of log]`
    const diagnostic = middleFailure ? '\nError-[SCAN] Error or failure signature found during full-file scan' : ''
    const scanMarker = scanComplete ? '' : '\n[orca-eda-regression: full scan incomplete]'
    const text = `${headText}\n${marker}${diagnostic}${scanMarker}\n${tailText}`
    return { text, truncated: true, totalBytes, readBytes, omittedBytes }
  } finally {
    await handle.close()
  }
}
