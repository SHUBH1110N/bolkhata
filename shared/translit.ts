// Devanagari -> Roman, the rough way a shopkeeper would type it: "सुरेश जी" -> "suresh ji", "मंदिर के पास वाले" ->
// "mandir ke pas vale". A safety net, not a linguist: the model is told to write names in Roman script, and now and
// then it leaves a new name in Devanagari. Code then cannot match it (matching works on Roman letters), so a sale for
// "सुरेश जी" once landed on another customer's khata (found 2026-11-30). This keeps names matchable and readable.

const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h',
  क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f',
};
// With a nukta (the dot below) written as its own character after the consonant.
const NUKTA: Record<string, string> = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f' };
const VOWELS: Record<string, string> = { अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' };
const MATRAS: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
const DIGITS = '०१२३४५६७८९';
const VIRAMA = '्';
const NUKTA_MARK = '़';

export const hasDevanagari = (text: string | null | undefined): boolean => /[ऀ-ॿ]/.test(text ?? '');

interface Syllable {
  text: string;
  /** A bare consonant: it carries the unwritten "a" unless that is dropped. */
  bare: boolean;
  /** Has a written vowel sign. */
  vowel: boolean;
}

function word(w: string): string {
  const parts: Syllable[] = [];
  const chars = [...w];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch in CONSONANTS) {
      let roman = CONSONANTS[ch]!;
      if (chars[i + 1] === NUKTA_MARK) {
        roman = NUKTA[ch] ?? roman;
        i++;
      }
      const next = chars[i + 1];
      if (next === VIRAMA) {
        parts.push({ text: roman, bare: false, vowel: false }); // half letter: no vowel at all
        i++;
      } else if (next !== undefined && next in MATRAS) {
        parts.push({ text: roman + MATRAS[next]!, bare: false, vowel: true });
        i++;
      } else {
        parts.push({ text: roman, bare: true, vowel: false });
      }
    } else if (ch in VOWELS) parts.push({ text: VOWELS[ch]!, bare: false, vowel: true });
    else if (ch === 'ं' || ch === 'ँ') parts.push({ text: 'पबभम'.includes(chars[i + 1] ?? '') ? 'm' : 'n', bare: false, vowel: false });
    else if (ch === 'ः') parts.push({ text: 'h', bare: false, vowel: false });
    else if (DIGITS.includes(ch)) parts.push({ text: String(DIGITS.indexOf(ch)), bare: false, vowel: false });
    else if (ch !== NUKTA_MARK && ch !== VIRAMA) parts.push({ text: ch, bare: false, vowel: false });
  }
  // The unwritten "a": spoken inside a word ("ramesh"), silent at the end ("suresh", not "suresha") and silent before
  // a consonant that has its own vowel sign when it is not the first letter ("kamla", "deyri").
  return parts
    .map((p, i) => {
      if (!p.bare) return p.text;
      const last = i === parts.length - 1;
      const next = parts[i + 1];
      const prev = parts[i - 1];
      const silent = (last && parts.length > 1) || (i > 0 && !!next?.vowel && !!prev && (prev.vowel || prev.bare) && i + 1 === parts.length - 1);
      return silent ? p.text : `${p.text}a`;
    })
    .join('');
}

/** Roman letters for any Devanagari in `text`; Latin letters, digits and spaces pass through untouched. */
export function toRoman(text: string): string {
  if (!hasDevanagari(text)) return text;
  return text
    .normalize('NFC')
    .split(/(\s+)/)
    .map((piece) => (hasDevanagari(piece) ? word(piece) : piece))
    .join('')
    .replace(/[।॥]/g, '')
    .trim();
}
