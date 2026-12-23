// UX19: one way of matching, used by the sidebar's search, the collection and the agents' search_history. The query is
// split at spaces; every word must appear in the message or in its conversation's title. A formula is matched by its TeX
// source with all spaces ignored, so the spaces inside a formula do not split it. No Node APIs here: the page uses it too.

export interface Term { tex: boolean; value: string }
export type Span = [start: number, end: number];

const texMark = /[\\$^_{}]/;
/** Reads as a word by itself: Chinese, or two or more letters or digits. Anything shorter may belong to a formula. */
const word = /\p{Script=Han}|^[\p{L}\p{N}-]{2,}$/u;

export function searchTerms(query: string): Term[] {
  const terms: Term[] = [];
  let run: string[] = [];
  // Neighbouring pieces such as `E = mc^2` are one formula when any of them is TeX; otherwise they are separate words.
  const close = () => {
    if (run.some((piece) => texMark.test(piece))) {
      const value = run.join("").replace(/^\$+|\$+$/g, "");
      if (value) terms.push({ tex: true, value });
    } else terms.push(...run.map((piece) => ({ tex: false, value: piece.toLocaleLowerCase() })));
    run = [];
  };
  for (const piece of query.split(/\s+/).filter(Boolean)) {
    if (texMark.test(piece) || !word.test(piece)) { run.push(piece); continue; }
    close();
    terms.push({ tex: false, value: piece.toLocaleLowerCase() });
  }
  close();
  return terms;
}

/** Whitespace-free text and, for each of its characters, the offset in the original: TeX matches however it is spaced. */
function squeeze(text: string) {
  let value = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) { value += text[i]; at.push(i); }
  return { value, at };
}

/** Where a term first appears in a text. */
export function locate(term: Term, text: string): Span | undefined {
  if (!term.tex) {
    const start = text.toLocaleLowerCase().indexOf(term.value);
    return start < 0 ? undefined : [start, start + term.value.length];
  }
  const { value, at } = squeeze(text);
  const start = value.indexOf(term.value);
  return start < 0 ? undefined : [at[start], at[start + term.value.length - 1] + 1];
}

/** Every word is in the text. */
export const matchesAll = (terms: Term[], text: string) => terms.length > 0 && terms.every((term) => locate(term, text));

/** A message matches when every word is in it or in the title, and at least one in the message itself (else a title
 *  that holds them all would bring in the whole conversation). Returns where its words are. */
export function matchMessage(terms: Term[], text: string, title: string): Span[] | undefined {
  const spans: Span[] = [];
  for (const term of terms) {
    const span = locate(term, text);
    if (span) spans.push(span);
    else if (!locate(term, title)) return;
  }
  return spans.length ? spans : undefined;
}

/** The parts of a text to show around its matches; overlapping parts are joined. */
export function passages(spans: Span[], length: number, before: number, after: number): Span[] {
  const parts: Span[] = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const from = Math.max(0, start - before), to = Math.min(length, end + after), last = parts.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else parts.push([from, to]);
  }
  return parts;
}
