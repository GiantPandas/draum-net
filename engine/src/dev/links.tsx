/** Opens a game file in the Script tab, at a line when given. */
export type OpenSource = (path: string, line?: number) => void;

const REF = /([\w@.\-/]+\.(?:m?js|json|html|css|md|txt|glsl|vert|frag)):(\d+)(?::(\d+))?/g;

/** Text with every `file:line` (or `file:line:col`) of a game file as a link that opens it in the Script tab. */
export function LinkText({ text, files, openSource }: { text: string; files: ReadonlySet<string>; openSource: OpenSource }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(REF)) {
    if (!files.has(m[1])) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    const line = Number(m[2]);
    parts.push(
      <a key={m.index} className="src" href="#" onClick={(e) => (e.preventDefault(), openSource(m[1], line))} title={`Open ${m[1]} at line ${line}`}>
        {m[0]}
      </a>,
    );
    last = m.index + m[0].length;
  }
  if (!parts.length) return <>{text}</>;
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
