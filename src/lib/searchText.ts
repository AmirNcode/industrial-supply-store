import { latinDigits } from "./digits";

/**
 * One spelling for text that is typed several ways in Persian.
 *
 * "پمپ‌های" is written with a half-space (U+200C), with an ordinary space or
 * run together, and an Arabic keyboard sends ي and ك for ی and ک. Buyers and
 * sales use all of them. Folding happens as a search runs: what sales typed is
 * stored and shown untouched.
 *
 * It is done here and in the query, not in `catalog_search_words`
 * (db/extensions.sql). An index over every product is built from that
 * function, so changing it would leave the live index silently out of step
 * until someone rebuilt it.
 */
const HALF_SPACE = "\u200c";
const LETTERS_FROM = "يىكۀة";
const LETTERS_TO = "ییکهه";
const DIGITS = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
/** Vowel marks, the letter-stretching tatweel, and invisible direction marks picked up by copy and paste. */
const DROPPED = "\u0640\u064b\u064c\u064d\u064e\u064f\u0650\u0651\u0652\u0653\u0654\u0655\u0670\u200e\u200f\u2066\u2067\u2068\u2069\u202a\u202b\u202c\u202d\u202e\u00ad\u2060\ufeff";
const DROPPED_CHARS = new RegExp(`[${DROPPED}]`, "g");
const LETTER_CHARS = new RegExp(`[${LETTERS_FROM}]`, "g");

/**
 * The same folding for a stored Persian name, as arguments to PostgreSQL's
 * `translate`: characters in `from` with no partner in `to` are removed.
 *
 * The half-space is removed here but becomes a space in `foldSearch`. Ranking
 * compares names with their spaces taken out, so the two still meet, and a
 * stored word keeps the rank it always had: "گوش" is found inside "شش‌گوش",
 * not promoted to a word of its own.
 */
export const STORED_FOLD = {
  from: LETTERS_FROM + DIGITS + HALF_SPACE + DROPPED,
  to: LETTERS_TO + latinDigits(DIGITS) + " ",
};

/** What a buyer typed, in the one spelling search compares. Plain English text only loses extra spaces. */
export function foldSearch(typed: string): string {
  return latinDigits(typed)
    .replace(DROPPED_CHARS, "")
    .replace(LETTER_CHARS, (char) => LETTERS_TO[LETTERS_FROM.indexOf(char)])
    .replace(/[\s\u200b\u200c\u200d]+/g, " ")
    .trim();
}

/** Longer than any real search. Past it words are matched as typed, which keeps the query small. */
const MAX_VARIED_WORDS = 12;

/**
 * The full-text query for a search typed in Persian, or null when it was not.
 *
 * Product text is indexed as sales typed it, where "پمپ‌های" is one word. So
 * each word may also match joined to the one or two before it, and in its
 * Arabic-keyboard spelling. The result depends only on the folded text, so
 * every spelling of a search finds the same products.
 */
export function persianTsQuery(typed: string): string | null {
  if (!/[\u0600-\u06ff]/.test(typed)) return null;
  const words = foldSearch(typed)
    .toLowerCase()
    .split(" ")
    // ASCII punctuation goes, as in `catalog_search_words`. That also removes
    // every character that means something to to_tsquery.
    .map((word) => word.replace(/[!-/:-@[-`{-~®™©]/g, ""))
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (words.length === 0) return null;
  return words
    .map((word, i) => {
      const spellings = new Set([word]);
      if (i < MAX_VARIED_WORDS) {
        for (const from of [i - 1, i - 2]) {
          if (from < 0) continue;
          spellings.add(words.slice(from, i + 1).join(HALF_SPACE));
          spellings.add(words.slice(from, i + 1).join(""));
        }
        for (const spelling of [...spellings]) {
          spellings.add(spelling.replace(/ی/g, "ي").replace(/ک/g, "ك"));
        }
        if (/^\d+$/.test(word)) spellings.add(word.replace(/\d/g, (digit) => DIGITS[Number(digit)]));
      }
      return `(${[...spellings].map((spelling) => `'${spelling}':*`).join(" | ")})`;
    })
    .join(" & ");
}
