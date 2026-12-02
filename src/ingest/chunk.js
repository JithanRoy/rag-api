// Step 2: chunkText(...)
// Step 2: chunkText(text, { size, overlap }) -> string[]

export function chunkText(text, { size = 1000, overlap = 200 } = {}) {
  if (overlap >= size) throw new Error("overlap must be smaller than size");

  // Normalize: unify line endings, collapse runs of spaces/tabs, cap blank lines
  const clean = text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const chunks = [];
  let start = 0;

  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);

    // Not at the end yet? Back up to a natural break in the second half of the window
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const minBreak = Math.floor(size / 2);
      const breaks = [
        window.lastIndexOf("\n\n"),
        window.lastIndexOf(". "),
        window.lastIndexOf("\n"),
        window.lastIndexOf(" "),
      ];
      const cut = breaks.find((i) => i >= minBreak);
      if (cut !== undefined) end = start + cut + 1;
    }

    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);

    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1); // always move forward
  }

  return chunks;
}