export async function sourceFingerprint(
  source: string
): Promise<{ sourceHash: string; sourceBytes: number }> {
  const bytes = new TextEncoder().encode(source)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return {
    sourceHash: Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join(''),
    sourceBytes: bytes.byteLength
  }
}
