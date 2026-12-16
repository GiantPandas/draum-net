/**
 * The hash the manifest records for an asset: sha256 over its files (the asset and every file it imports), each as
 * its path relative to the asset folder and its text, in path order. Hex.
 */
export async function hashSources(files: { path: string; text: string }[]): Promise<string> {
  const enc = new TextEncoder();
  const parts = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).flatMap((f) => [enc.encode(f.path), new Uint8Array([0]), enc.encode(f.text), new Uint8Array([0])]);
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  const digest = await crypto.subtle.digest("SHA-256", all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
