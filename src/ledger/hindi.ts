// Text for the Hindi voice. Sarvam reads Devanagari well and romanised Hindi badly, and it reads digits
// unpredictably ("0" came out as "शून्य" mid-number in an earlier project), so amounts are spelled out here.

import { dayOfMonth, monthNameHi } from './dates.ts';

const UPTO_99 = [
  'शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
  'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस',
  'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस',
  'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस',
  'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास',
  'पचास', 'इक्यावन', 'बावन', 'तिरपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ',
  'साठ', 'इकसठ', 'बासठ', 'तिरसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर',
  'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी',
  'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी',
  'नब्बे', 'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पंचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे',
];

/** 1240 → "एक हज़ार दो सौ चालीस". Whole numbers only. */
export function hindiNumber(n: number): string {
  n = Math.round(Math.abs(n));
  if (n < 100) return UPTO_99[n]!;
  const out: string[] = [];
  const take = (size: number, word: string) => {
    const count = Math.floor(n / size);
    if (count > 0) {
      out.push(hindiNumber(count), word);
      n %= size;
    }
  };
  take(10_000_000, 'करोड़');
  take(100_000, 'लाख');
  take(1000, 'हज़ार');
  take(100, 'सौ');
  if (n > 0) out.push(UPTO_99[n]!);
  return out.join(' ');
}

/** Paise → "एक सौ अस्सी रुपये". Paise are dropped in speech; the screen shows the exact figure. */
export const hindiRupees = (paise: number): string => `${hindiNumber(Math.round(paise / 100))} रुपये`;

/** Quantities: 2 → "दो", 0.25 → "पाव", 1.5 → "डेढ़", 2.5 → "ढाई", 0.5 → "आधा". */
export function hindiQty(q: number): string {
  if (q === 0.25) return 'पाव';
  if (q === 0.5) return 'आधा';
  if (q === 0.75) return 'पौन';
  if (q === 1.5) return 'डेढ़';
  if (q === 2.5) return 'ढाई';
  if (Number.isInteger(q)) return hindiNumber(q);
  const whole = Math.floor(q);
  const frac = q - whole;
  if (frac === 0.5) return `साढ़े ${hindiNumber(whole)}`;
  if (frac === 0.25) return `सवा ${hindiNumber(whole)}`;
  if (frac === 0.75) return `पौने ${hindiNumber(whole + 1)}`;
  return String(q);
}

const UNITS_HI: Record<string, string> = {
  kg: 'किलो',
  kilo: 'किलो',
  g: 'ग्राम',
  gram: 'ग्राम',
  litre: 'लीटर',
  l: 'लीटर',
  packet: 'पैकेट',
  piece: '',
  loaf: '',
  dozen: 'दर्जन',
};

export const hindiUnit = (unit: string | null): string => (unit ? (UNITS_HI[unit.toLowerCase()] ?? unit) : '');

/** "2026-11-28" → "अट्ठाईस नवंबर" */
export const hindiDate = (date: string): string => `${hindiNumber(dayOfMonth(date))} ${monthNameHi(date)}`;

/** A phone number read digit by digit. */
export const hindiDigits = (digits: string): string =>
  digits
    .split('')
    .map((d) => UPTO_99[Number(d)] ?? d)
    .join(' ');
