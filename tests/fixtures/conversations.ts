// Whole conversations, the way a shopkeeper actually talks to the app: several turns, with the app's own question in
// between. `npm run convo:eval` plays each one through the real model and the real engine, with no sound and no browser.
//
// The sentences are written the way Sarvam speech-to-text returns them: Devanagari, with English words and digits in
// Latin ("2 किलो", "₹500", "Surf", "UPI"). That matters: the model reads Hindi-script text a little differently from
// typed Roman text, and the bugs found on 2026-11-30 only showed up in this form.
//
// Every conversation starts from the fresh demo shop (src/ledger/seed.ts):
//   Sharma ji 2 number block waale ₹1,060 · Sharma ji dairy waale ₹300 · Gupta ji mandir waale ₹850 · Verma ji ₹0
//   Cheeni ₹45/kg · Surf ₹90 · Aata ₹40/kg · Chawal ₹60/kg · Daal ₹120/kg · Bread ₹40 · Maggi ₹14

import type { Ledger } from '../../src/ledger/types.ts';

export interface Turn {
  say: string;
  /** What the app's reply (Roman text) must match. */
  expect: RegExp;
  /** What must NOT be in the reply. */
  not?: RegExp;
}

export interface Conversation {
  name: string;
  turns: Turn[];
  /** Balances in rupees after the last turn, by customer id. */
  balances?: Record<string, number>;
  /** Any other check on the final ledger. Returns a problem, or null. */
  check?: (l: Ledger) => string | null;
}

export const BLOCK = 'c-sharma-block';
export const DAIRY = 'c-sharma-dairy';
export const VERMA = 'c-verma';
export const GUPTA = 'c-gupta';

const saved = /Likh diya/;
const lastActive = (l: Ledger) => l.entries.filter((e) => e.status === 'active').sort((a, b) => b.createdAt - a.createdAt)[0];

export const CONVERSATIONS: Conversation[] = [
  {
    name: 'udhaar sale to the only Verma ji, then a follow-up and thanks',
    turns: [
      { say: 'वर्मा जी को 2 किलो चीनी और एक Surf दिया, उधार में लिख दो।', expect: /Verma ji school ke paas\. Cheeni 2 kg, Surf 1 packet\. ₹180 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Verma ji ka kul baaki ₹180\./ },
      { say: 'उनका अब कितना बाकी है?', expect: /Verma ji school ke paas ka ₹180 baaki hai/ },
      { say: 'ठीक है, धन्यवाद।', expect: /Ji, dhanyawaad Gupta ji/ },
    ],
    balances: { [VERMA]: 180 },
  },
  {
    name: 'two Sharma jis: the app asks which, the draft says udhaar, the customer had paid',
    turns: [
      { say: 'शर्मा जी ने 1 किलो आटा लिया।', expect: /Kaunse Sharma ji\?/ },
      { say: 'डेयरी वाले।', expect: /Sharma ji dairy waale\. Aata 1 kg\. ₹40 udhaar\. Sahi hai\?/ },
      { say: 'नहीं, पैसे दे दिए उन्होंने।', expect: /Aata 1 kg\. ₹40 ka bill, poora cash se mila\. Sahi hai\?/ },
      { say: 'हाँ जी, लिख दो।', expect: /Likh diya\. Sharma ji ka kul baaki ₹300\./ },
    ],
    balances: { [DAIRY]: 300, [BLOCK]: 1060 },
  },
  {
    name: 'a bill with a total and part payment, then the paid amount is corrected',
    turns: [
      { say: 'गुप्ता जी का 450 का सामान हुआ, 200 दिए, बाकी उधार।', expect: /Gupta ji mandir waale\. ₹450 ka bill, ₹200 mile, ₹250 udhaar\. Sahi hai\?/ },
      { say: 'नहीं, 250 दिए थे।', expect: /₹450 ka bill, ₹250 mile, ₹200 udhaar\. Sahi hai\?/ },
      { say: 'ठीक है।', expect: /Likh diya\. Gupta ji ka kul baaki ₹1,050\./ },
    ],
    balances: { [GUPTA]: 1050 },
  },
  {
    name: 'a UPI payment, then another customer clears everything',
    turns: [
      { say: '2 नंबर ब्लॉक वाले शर्मा जी ने ₹500 दिए, PhonePe से।', expect: /Sharma ji 2 number block waale se ₹500 mile, UPI\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Ab ₹560 baaki\./ },
      { say: 'गुप्ता जी ने पूरा हिसाब साफ कर दिया।', expect: /Gupta ji mandir waale se ₹850 mile, cash\. Sahi hai\?/ },
      { say: 'हाँ सही है।', expect: /Likh diya\. Hisaab saaf\./ },
      { say: 'गुप्ता जी का कितना बाकी है?', expect: /Gupta ji ka hisaab saaf hai/ },
    ],
    balances: { [BLOCK]: 560, [GUPTA]: 0 },
  },
  {
    name: 'a new customer in the middle of a sale, then their phone number',
    turns: [
      { say: 'रमेश जी को एक Surf दिया, उधार।', expect: /Ramesh ji naye customer hain\. Jod doon\?/ },
      { say: 'हाँ', expect: /Ramesh ji\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Ramesh ji ka kul baaki ₹90\. Phone number bata dijiye/ },
      { say: '98765 43210', expect: /Ramesh ji ka number 9876543210 save karoon\?/ },
      { say: 'हाँ', expect: /Ramesh ji ka number save ho gaya/ },
    ],
    check: (l) => (l.customers.find((c) => c.name === 'Ramesh ji')?.phone === '9876543210' ? null : 'Ramesh ji has no phone number saved'),
  },
  {
    name: 'only adding a customer, "baad mein" for the number, then straight to the next sale',
    turns: [
      { say: 'नया customer जोड़ो, सुरेश जी, मंदिर के पास वाले।', expect: /Suresh ji \(mandir ke pa+s wa+le\) naye customer hain\. Jod doon\?/ },
      { say: 'हाँ', expect: /Suresh ji jud gaye\. Phone number bata dijiye/ },
      { say: 'बाद में बता दूँगा।', expect: /Theek hai, baad mein/ },
      { say: 'सुरेश जी को 2 Maggi दिए, उधार।', expect: /Suresh ji mandir ke pa+s wa+le\. Maggi 2 packet\. ₹28 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Suresh ji ka kul baaki ₹28\./ },
      { say: 'वर्मा जी ने 100 रुपये दिए।', expect: /Verma ji school ke paas se ₹100 mile, cash\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. ₹100 advance jama hai\./ },
    ],
    balances: { [VERMA]: -100 },
  },
  {
    name: 'questions one after another, with "aur kal?" and "unhone" follow-ups',
    turns: [
      { say: 'आज कितनी बिक्री हुई?', expect: /Aaj ₹565 ki sale hui, 3 bill\./ },
      { say: 'और कल?', expect: /29 Nov ko ₹225 ki sale hui, 2 bill\./ },
      { say: 'सबसे ज़्यादा उधार किसका है?', expect: /Sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060/ },
      { say: 'उन्होंने last payment कब किया था?', expect: /Sharma ji 2 number block waale ne 27 Nov ko ₹500 diye the/ },
      { say: 'इस महीने सबसे ज़्यादा क्या बिका?', expect: /November mein sabse zyada (Cheeni|Surf) bika/ },
    ],
  },
  {
    name: 'a saved bill is fixed, then removed',
    turns: [
      { say: 'वर्मा जी को 2 किलो चीनी, उधार।', expect: /Cheeni 2 kg\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Verma ji ka kul baaki ₹90/ },
      { say: 'अरे पिछली entry गलत है, 90 नहीं 135 का bill था।', expect: /Verma ji school ke paas ka 30 Nov ka ₹90 ka bill ₹135 kar doon\?/ },
      { say: 'हाँ', expect: /Badal diya\. Verma ji ka kul baaki ₹135\./ },
      { say: 'पिछली entry हटा दो।', expect: /Verma ji school ke paas ka 30 Nov ka ₹135 ka bill hata doon\?/ },
      { say: 'हाँ', expect: /Hata diya\. Verma ji ka hisaab saaf hai\./ },
    ],
    balances: { [VERMA]: 0 },
  },
  {
    name: 'a change of mind, then a new sentence while a draft is still waiting',
    turns: [
      { say: 'गुप्ता जी को 1 किलो दाल, उधार।', expect: /Daal 1 kg\. ₹120 udhaar\. Sahi hai\?/ },
      { say: 'रहने दो, मत लिखो।', expect: /Theek hai, hata diya/ },
      { say: 'डेयरी वाले शर्मा जी को 2 ब्रेड दिए, cash दे दिया।', expect: /Sharma ji dairy waale\. Bread 2 loaf\. ₹80 ka bill, poora cash se mila\. Sahi hai\?/ },
      // The shopkeeper never said haan to the bread. A new sentence must not save it silently, and should say so.
      { say: 'वर्मा जी ने 50 रुपये दिए।', expect: /save nahi hua.*Verma ji school ke paas se ₹50 mile/ },
      { say: 'हाँ', expect: /Likh diya/ },
    ],
    balances: { [GUPTA]: 850, [DAIRY]: 300, [VERMA]: -50 },
    check: (l) => (l.entries.some((e) => e.items.some((i) => i.name === 'Bread') && e.date === '2026-11-30' && e.customerId === DAIRY && e.id.startsWith('seed') === false) ? 'the unconfirmed bread bill was saved' : null),
  },
  {
    name: 'a quantity is corrected on the draft and the total follows',
    turns: [
      { say: '2 नंबर ब्लॉक वाले शर्मा जी, 2 किलो चीनी और एक Surf, उधार।', expect: /Cheeni 2 kg, Surf 1 packet\. ₹180 udhaar\. Sahi hai\?/ },
      { say: 'नहीं, चीनी 3 किलो थी।', expect: /Cheeni 3 kg, Surf 1 packet\. ₹225 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Sharma ji ka kul baaki ₹1,285/ },
    ],
    balances: { [BLOCK]: 1285 },
  },
  {
    name: 'the wrong Sharma ji on the draft is corrected',
    turns: [
      { say: 'शर्मा जी 2 नंबर ब्लॉक वाले को 1 किलो चावल, उधार।', expect: /Sharma ji 2 number block waale\. Chawal 1 kg\. ₹60 udhaar/ },
      { say: 'नहीं नहीं, डेयरी वाले शर्मा जी।', expect: /Sharma ji dairy waale\. Chawal 1 kg\. ₹60 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Sharma ji ka kul baaki ₹360/ },
    ],
    balances: { [BLOCK]: 1060, [DAIRY]: 360 },
  },
  {
    name: 'a cash sale with no name, a return, then the day\'s cash',
    turns: [
      { say: '250 की बिक्री हुई, cash में।', expect: /Cash bikri\. ₹250 ka bill, poora cash se mila\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Cash bikri ₹250\./ },
      { say: 'गुप्ता जी ने एक Surf वापस किया।', expect: /Gupta ji mandir waale: Surf 1 packet wapas, ₹90 kam karoon\?/ },
      { say: 'हाँ', expect: /Wapsi likh di\. Gupta ji ka kul baaki ₹760\./ },
      // Seed cash today is ₹475 (45 + 270 + 160 by UPI is separate); plus the ₹250 cash sale.
      { say: 'आज कितना cash आया और कितना उधार गया?', expect: /Aaj ₹\S+ aaya .*udhaar gaya\./ },
    ],
    balances: { [GUPTA]: 760 },
  },
  {
    name: 'a reminder to one customer, then month-end bills to everyone',
    turns: [
      { say: 'गुप्ता जी को reminder भेज दो।', expect: /Gupta ji ka udhaar bill taiyaar hai\. WhatsApp dabaiye\./ },
      { say: 'सबको इस महीने का bill भेज दो।', expect: /November ke bill 3 logon ko bhejoon\?/ },
      { say: 'हाँ', expect: /3 bill taiyaar hain/ },
    ],
  },
  {
    name: 'a greeting, two things the app cannot do, and thanks',
    turns: [
      { say: 'नमस्ते', expect: /Namaste Gupta ji/ },
      { say: 'आज मौसम कैसा है?', expect: /Yeh abhi mujhse nahi hoga/ },
      { say: 'इस महीने कितना मुनाफा हुआ?', expect: /Yeh abhi mujhse nahi hoga/ },
      { say: 'ठीक है धन्यवाद', expect: /Ji, dhanyawaad Gupta ji/ },
    ],
  },
  {
    name: 'no items and no total said: the app asks the amount',
    turns: [
      { say: 'डेयरी वाले शर्मा जी को कुछ सामान दिया है, उधार लिख दो।', expect: /Bill kitne ka hai\?/ },
      { say: 'डेढ़ सौ।', expect: /Sharma ji dairy waale\. ₹150 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Sharma ji ka kul baaki ₹450/ },
    ],
    balances: { [DAIRY]: 450 },
  },
  {
    name: 'a payment with no amount, from a customer who owes nothing',
    turns: [
      { say: 'वर्मा जी पैसे दे गए।', expect: /Kitne rupaye diye\?/ },
      { say: '200', expect: /Verma ji school ke paas se ₹200 mile, cash\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. ₹200 advance jama hai\./ },
    ],
    balances: { [VERMA]: -200 },
  },
  {
    name: 'kirana quantities: paav and dhai kilo',
    turns: [
      { say: '2 नंबर ब्लॉक वाले शर्मा जी, पाव किलो दाल और ढाई किलो चावल, उधार।', expect: /Daal 0\.25 kg, Chawal 2\.5 kg\. ₹180 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Sharma ji ka kul baaki ₹1,240/ },
    ],
    balances: { [BLOCK]: 1240 },
  },
  {
    name: 'opening a khata, the bahi, and everyone\'s balances',
    turns: [
      { say: 'डेयरी वाले शर्मा जी का खाता दिखाओ।', expect: /Sharma ji dairy waale ka hisaab\. Sharma ji ka kul baaki ₹300\./ },
      { say: 'बही खाता खोलो।', expect: /Khol diya/ },
      { say: 'किसका कितना बाकी है?', expect: /Sharma ji 2 number block waale ₹1,060, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\./ },
    ],
  },
  {
    name: 'hesitant speech with fillers and a repeated name',
    turns: [
      { say: 'अरे वो... क्या नाम है... हाँ गुप्ता जी, गुप्ता जी को आधा किलो चीनी दी है, लिख लो उधार में।', expect: /Gupta ji mandir waale\. Cheeni 0\.5 kg\. ₹22\.50 udhaar\. Sahi hai\?/ },
      { say: 'हाँ हाँ ठीक है।', expect: /Likh diya\. Gupta ji ka kul baaki ₹872\.50\./ },
    ],
    balances: { [GUPTA]: 872.5 },
  },
  {
    name: 'different ways of saying yes and no to a draft',
    turns: [
      { say: 'वर्मा जी को एक Surf, उधार।', expect: /₹90 udhaar\. Sahi hai\?/ },
      { say: 'बिल्कुल सही है।', expect: saved },
      { say: 'वर्मा जी को एक ब्रेड, उधार।', expect: /₹40 udhaar\. Sahi hai\?/ },
      { say: 'जी हाँ, लिख दीजिए।', expect: saved },
      { say: 'वर्मा जी को 1 किलो दाल, उधार।', expect: /₹120 udhaar\. Sahi hai\?/ },
      { say: 'गलत है, मत लिखो।', expect: /Theek hai, hata diya/ },
    ],
    balances: { [VERMA]: 130 },
  },
  {
    name: 'changing a saved phone number',
    turns: [
      { say: 'वर्मा जी का नंबर बदल दो, 98111 22233।', expect: /Verma ji school ke paas ka number 9811122233 save karoon\?/ },
      { say: 'हाँ', expect: /Verma ji ka number save ho gaya/ },
    ],
    check: (l) => (l.customers.find((c) => c.id === VERMA)?.phone === '9811122233' ? null : 'Verma ji\'s number did not change'),
  },
  {
    name: 'a bill written under the wrong Sharma ji is moved',
    turns: [
      { say: '2 नंबर ब्लॉक वाले शर्मा जी को 1 किलो चीनी, उधार।', expect: /₹45 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /kul baaki ₹1,105/ },
      { say: 'अरे ये वाला bill तो डेयरी वाले शर्मा जी का था।', expect: /Sharma ji dairy waale ke khate mein daal doon\?/ },
      { say: 'हाँ', expect: /Badal diya/ },
    ],
    balances: { [BLOCK]: 1060, [DAIRY]: 345 },
  },
  {
    name: '"100 abhi diye, 200 baad mein denge"',
    turns: [
      { say: 'डेयरी वाले शर्मा जी, 300 का सामान, 100 अभी दिए, 200 बाद में देंगे।', expect: /Sharma ji dairy waale\. ₹300 ka bill, ₹100 mile, ₹200 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Sharma ji ka kul baaki ₹500/ },
    ],
    balances: { [DAIRY]: 500 },
  },
  {
    name: 'several follow-ups about the same customer',
    turns: [
      { say: 'डेयरी वाले शर्मा जी का कितना बाकी है?', expect: /Sharma ji dairy waale ka ₹300 baaki hai/ },
      { say: 'उन्हें reminder भेज दो।', expect: /Sharma ji ka udhaar bill taiyaar hai/, not: /Kaunse/ },
      { say: 'उनका पिछला bill क्या था?', expect: /Sharma ji dairy waale ne 29 Nov ko ₹45 ka saaman liya/ },
      { say: 'उन्होंने इस महीने कितना उधार लिया?', expect: /Sharma ji dairy waale ne November mein ₹300 ka saaman udhaar liya/ },
    ],
  },
  {
    name: 'a payment from "Sharma ji": which one, "pehle waale", then the mode is corrected',
    turns: [
      { say: 'शर्मा जी ने 200 दिए।', expect: /Kaunse Sharma ji\?/ },
      { say: 'पहले वाले।', expect: /Sharma ji 2 number block waale se ₹200 mile, cash\. Sahi hai\?/ },
      { say: 'नहीं, UPI से दिए थे।', expect: /₹200 mile, UPI\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Ab ₹860 baaki\./ },
    ],
    balances: { [BLOCK]: 860 },
    check: (l) => (lastActive(l)?.mode === 'upi' ? null : 'the payment was not saved as UPI'),
  },
  {
    name: 'a sale paid in full by GPay, said in one sentence',
    turns: [
      { say: 'वर्मा जी ने 2 किलो चावल लिया, पूरे पैसे दे दिए, GPay से।', expect: /Verma ji school ke paas\. Chawal 2 kg\. ₹120 ka bill, poora UPI se mila\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Verma ji ka hisaab saaf hai\./ },
    ],
    balances: { [VERMA]: 0 },
  },
  {
    name: 'stray words with nothing waiting must not write anything',
    turns: [
      { say: 'हाँ', expect: /Awaaz saaf nahi aayi|Samajh nahi aaya|pending nahi/ },
      { say: 'अच्छा ठीक है', expect: /Awaaz saaf nahi aayi|Samajh nahi aaya|dhanyawaad|pending nahi/ },
    ],
    balances: { [BLOCK]: 1060, [DAIRY]: 300, [GUPTA]: 850, [VERMA]: 0 },
  },

  // ---- Second batch: other ways people say the same things, typed Roman text, and messier turns ----
  {
    name: 'typed in Roman letters (laptop): a UPI payment from one of two Sharma jis',
    turns: [
      { say: 'Sharma ji ne 500 diye, UPI se', expect: /Kaunse Sharma ji\?/ },
      { say: 'block 2 waale', expect: /Sharma ji 2 number block waale se ₹500 mile, UPI\. Sahi hai\?/ },
      { say: 'haan', expect: /Likh diya\. Ab ₹560 baaki\./ },
    ],
    balances: { [BLOCK]: 560 },
  },
  {
    name: 'a customer pays more than they owe',
    turns: [
      { say: 'डेयरी वाले शर्मा जी ने 500 दिए।', expect: /Sharma ji dairy waale se ₹500 mile, cash\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. ₹200 advance jama hai\./ },
    ],
    balances: { [DAIRY]: -200 },
  },
  {
    name: 'a bill on a date is cancelled',
    turns: [
      { say: 'गुप्ता जी का 25 तारीख वाला bill cancel कर दो।', expect: /Gupta ji mandir waale ka 25 Nov ka ₹760 ka bill hata doon\?/ },
      { say: 'हाँ', expect: /Hata diya\. Gupta ji ka kul baaki ₹90\./ },
    ],
    balances: { [GUPTA]: 90 },
  },
  {
    name: 'a saved payment is corrected',
    turns: [
      { say: 'वर्मा जी ने 300 दिए।', expect: /Verma ji school ke paas se ₹300 mile, cash\. Sahi hai\?/ },
      { say: 'हाँ', expect: /₹300 advance jama hai/ },
      { say: 'अभी वाली entry गलत है, 300 नहीं 200 दिए थे।', expect: /Verma ji school ke paas ka 30 Nov ka ₹300 ka payment ₹200 kar doon\?/ },
      { say: 'हाँ', expect: /Badal diya\. Verma ji ka ₹200 advance jama hai\./ },
    ],
    balances: { [VERMA]: -200 },
  },
  {
    name: 'this month\'s udhaar bill to one customer',
    turns: [{ say: '2 नंबर ब्लॉक वाले शर्मा जी को इस महीने का उधार का bill भेज दो।', expect: /Sharma ji ka udhaar bill taiyaar hai\. WhatsApp dabaiye\./ }],
  },
  {
    name: 'the bigger questions: week against week, how many above, who has not paid, top 3',
    turns: [
      { say: 'इस हफ्ते का हिसाब बताओ, पिछले हफ्ते से ज़्यादा है या कम?', expect: /ki sale, usse pehle ₹\S+\. / },
      { say: 'कितने लोगों का 500 से ऊपर उधार है?', expect: /2 logon ka ₹500 se upar udhaar hai: Sharma ji 2 number block waale, Gupta ji mandir waale\./ },
      { say: 'किसने 2 महीने से payment नहीं की?', expect: /sirf Sharma ji dairy waale ne koi payment nahi di\. ₹300 baaki hai\./ },
      { say: 'Top 3 सबसे ज़्यादा बाकी वाले कौन हैं?', expect: /Sabse zyada baaki: Sharma ji 2 number block waale ₹1,060, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\./ },
    ],
  },
  {
    name: 'the shopkeeper says no to adding a new customer',
    turns: [
      { say: 'महेश जी को 1 किलो चीनी, उधार।', expect: /Mahesh ji naye customer hain\. Jod doon\?/ },
      { say: 'नहीं', expect: /Theek hai, nahi joda/ },
    ],
    check: (l) => (l.customers.length === 4 ? null : `expected 4 customers, found ${l.customers.length}`),
  },
  {
    name: 'a name the phone misheard a little ("Sarma ji")',
    turns: [
      { say: 'सरमा जी डेयरी वाले को एक Surf, उधार।', expect: /Sharma ji dairy waale\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Sharma ji ka kul baaki ₹390/ },
    ],
    balances: { [DAIRY]: 390 },
    check: (l) => (l.customers.length === 4 ? null : 'a new customer was created for a misheard name'),
  },
  {
    name: 'a return from "Sharma ji": the app must ask which one',
    turns: [
      { say: 'शर्मा जी ने Surf वापस किया, 90 कम करो।', expect: /Kaunse Sharma ji\?/ },
      { say: '2 नंबर ब्लॉक वाले।', expect: /Sharma ji 2 number block waale: Surf wapas, ₹90 kam karoon\?/ },
      { say: 'हाँ', expect: /Wapsi likh di\. Sharma ji ka kul baaki ₹970\./ },
    ],
    balances: { [BLOCK]: 970, [DAIRY]: 300 },
  },
  {
    name: 'a counter sale with items and no name, paid by UPI',
    turns: [
      { say: 'एक Surf और 2 किलो चीनी बिका, UPI से।', expect: /Cash bikri\. Surf 1 packet, Cheeni 2 kg\. ₹180 ka bill, poora UPI se mila\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Cash bikri ₹180\./ },
    ],
    balances: { [BLOCK]: 1060, [DAIRY]: 300, [GUPTA]: 850, [VERMA]: 0 },
  },
  {
    name: 'a question asked while a bill is still waiting for haan',
    turns: [
      { say: 'वर्मा जी को एक Surf, उधार।', expect: /₹90 udhaar\. Sahi hai\?/ },
      { say: 'डेयरी वाले शर्मा जी का कितना बाकी है?', expect: /^Pichla wala save nahi hua\. Sharma ji dairy waale ka ₹300 baaki hai\./ },
    ],
    balances: { [VERMA]: 0 },
  },
  {
    name: 'amounts said in number words',
    turns: [
      { say: 'गुप्ता जी ने साढ़े तीन सौ रुपये दिए।', expect: /Gupta ji mandir waale se ₹350 mile, cash\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Ab ₹500 baaki/ },
      { say: 'वर्मा जी का ढाई सौ का सामान, पूरा उधार।', expect: /Verma ji school ke paas\. ₹250 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Verma ji ka kul baaki ₹250/ },
    ],
    balances: { [GUPTA]: 500, [VERMA]: 250 },
  },
  {
    name: 'a total that is not the price-list total, then corrected',
    turns: [
      { say: 'वर्मा जी, 2 किलो चीनी, 100 रुपये का, उधार।', expect: /Cheeni 2 kg\. ₹100 udhaar\. Sahi hai\?/ },
      { say: 'नहीं, 90 का था।', expect: /Cheeni 2 kg\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Verma ji ka kul baaki ₹90/ },
    ],
    balances: { [VERMA]: 90 },
  },
  {
    name: 'a phone number said in reply to "Jod doon?"',
    turns: [
      { say: 'पिंकी के पापा को एक ब्रेड, उधार।', expect: /Pinky ke papa naye customer hain\. Jod doon\?/ },
      { say: '98290 11223', expect: /Pinky ke papa, number 9829011223\. Jod doon\?/ },
      { say: 'हाँ', expect: /Pinky ke papa\. Bread 1 loaf\. ₹40 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Pinky ke papa ka kul baaki ₹40\.$/ },
    ],
    check: (l) => (l.customers.find((c) => /pinky ke papa/i.test(c.name))?.phone === '9829011223' ? null : 'the number said at "Jod doon?" was not saved'),
  },
  {
    name: 'yesterday\'s bill: asked to delete, then "rehne do"',
    turns: [
      { say: 'डेयरी वाले शर्मा जी का कल वाला bill हटा दो।', expect: /Sharma ji dairy waale ka 29 Nov ka ₹45 ka bill hata doon\?/ },
      { say: 'नहीं, रहने दो।', expect: /Theek hai, kuch nahi badla/ },
    ],
    balances: { [DAIRY]: 300 },
  },
  {
    name: 'typed in Roman letters: a part-paid bill, the khata, and "unhone last time kya liya"',
    turns: [
      { say: 'Verma ji ko 2 kilo aata aur 1 kilo daal, 200 rupaye ka, 100 diye baaki udhaar', expect: /Verma ji school ke paas\. Aata 2 kg, Daal 1 kg\. ₹200 ka bill, ₹100 mile, ₹100 udhaar\. Sahi hai\?/ },
      { say: 'haan', expect: /Verma ji ka kul baaki ₹100/ },
      { say: 'Verma ji ka hisaab dikhao', expect: /Verma ji school ke paas ka hisaab\. Verma ji ka kul baaki ₹100\./ },
      { say: 'unhone last time kya liya tha?', expect: /Verma ji school ke paas ne 30 Nov ko ₹200 ka saaman liya: Aata 2 kg, Daal 1 kg\. ₹100 diye, ₹100 udhaar\./ },
    ],
    balances: { [VERMA]: 100 },
  },
  {
    name: 'words to the customer in the shop come first, then the sale',
    turns: [
      { say: 'हाँ भैया एक मिनट रुको... गुप्ता जी के खाते में 2 Maggi लिख दो, उधार।', expect: /Gupta ji mandir waale\. Maggi 2 packet\. ₹28 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Gupta ji ka kul baaki ₹878/ },
    ],
    balances: { [GUPTA]: 878 },
  },
  {
    name: 'two udhaar sales, then "aaj kitna udhaar gaya"',
    turns: [
      { say: 'वर्मा जी को एक Surf, उधार।', expect: /₹90 udhaar/ },
      { say: 'हाँ', expect: /Likh diya/ },
      { say: 'डेयरी वाले शर्मा जी को 1 किलो चीनी, उधार।', expect: /₹45 udhaar/ },
      { say: 'हाँ', expect: /Likh diya/ },
      { say: 'आज कितना उधार गया?', expect: /Aaj ₹225 ka saaman udhaar gaya: (Gupta ji mandir waale ₹90, Verma ji school ke paas ₹90|Verma ji school ke paas ₹90, Gupta ji mandir waale ₹90), Sharma ji dairy waale ₹45\./ },
    ],
    balances: { [VERMA]: 90, [DAIRY]: 345 },
  },

  // ---- The three questions for the demo video: each one leans on the answer before it ----
  {
    name: 'demo video (spoken): November udhaar with the split, "inme se sabse zyada", "inka October mein"',
    turns: [
      { say: 'नवंबर में total उधार कितना था?', expect: /November mein ₹2,710 ka saaman udhaar gaya: Sharma ji 2 number block waale ₹1,560, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\./ },
      { say: 'इनमें से सबसे ज़्यादा उधार किसका था?', expect: /November mein sabse zyada udhaar Sharma ji 2 number block waale ne liya: ₹1,560\./ },
      { say: 'इनका अक्टूबर में कितना उधार था?', expect: /Sharma ji 2 number block waale ne October mein ₹400 ka saaman udhaar liya\./ },
    ],
  },
  {
    name: 'demo video (typed): the same three questions in Roman letters',
    turns: [
      { say: 'November me total udhaar kitna tha?', expect: /November mein ₹2,710 ka saaman udhaar gaya: Sharma ji 2 number block waale ₹1,560, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\./ },
      { say: 'Inme se sabse zyada udhaar kiska tha?', expect: /November mein sabse zyada udhaar Sharma ji 2 number block waale ne liya: ₹1,560\./ },
      { say: 'Inka October me kitna udhaar tha?', expect: /Sharma ji 2 number block waale ne October mein ₹400 ka saaman udhaar liya\./ },
    ],
  },

  // ---- Memory: sentences that only make sense with the turns before them ----
  {
    name: 'memory: "aur October me?" keeps the question, "usi mahine" keeps the month',
    turns: [
      { say: 'November me total udhaar kitna tha?', expect: /November mein ₹2,710 ka saaman udhaar gaya/ },
      { say: 'Aur October me?', expect: /October mein ₹645 ka saaman udhaar gaya: Sharma ji 2 number block waale ₹400, Gupta ji mandir waale ₹245\./ },
      { say: 'Usi mahine kitna udhaar wapas aaya?', expect: /October mein ₹645 udhaar wapas aaya\./ },
    ],
  },
  {
    name: 'memory (spoken): the same in Hindi script',
    turns: [
      { say: 'नवंबर में total उधार कितना था?', expect: /November mein ₹2,710 ka saaman udhaar gaya/ },
      { say: 'और अक्टूबर में?', expect: /October mein ₹645 ka saaman udhaar gaya/ },
      { say: 'उसी महीने कितना उधार वापस आया?', expect: /October mein ₹645 udhaar wapas aaya\./ },
    ],
  },
  {
    name: 'memory: "unko reminder bhej do" and "unhone" after "sabse kam udhaar kiska hai"',
    turns: [
      { say: 'Sabse kam udhaar kiska hai?', expect: /Sabse kam Sharma ji dairy waale ka baaki hai: ₹300\./ },
      { say: 'Unko reminder bhej do', expect: /Sharma ji ka udhaar bill taiyaar hai\. WhatsApp dabaiye\./, not: /Kaunse|Kiske/ },
      { say: 'Unhone last payment kab ki thi?', expect: /Sharma ji dairy waale ne abhi tak koi payment nahi kiya\./ },
    ],
  },
  {
    name: 'memory: a sale "unke khate mein" goes to the customer just discussed, and the read-back names them',
    turns: [
      { say: 'Verma ji ka kitna baaki hai?', expect: /Verma ji ka hisaab saaf hai/ },
      { say: 'Ek Surf likh do unke khate mein, udhaar', expect: /^Verma ji school ke paas\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'haan', expect: /Likh diya\. Verma ji ka kul baaki ₹90\./ },
    ],
    balances: { [VERMA]: 90, [GUPTA]: 850, [BLOCK]: 1060, [DAIRY]: 300 },
  },
  {
    name: 'memory (spoken): "उनके खाते में" in Hindi script',
    turns: [
      { say: 'वर्मा जी का कितना बाकी है?', expect: /Verma ji ka hisaab saaf hai/ },
      { say: 'एक Surf और लिख दो उनके खाते में, उधार।', expect: /^Verma ji school ke paas\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Likh diya\. Verma ji ka kul baaki ₹90\./ },
    ],
    balances: { [VERMA]: 90 },
  },
  {
    name: 'memory must not leak: a sale with no name after talk about two customers is a counter sale',
    turns: [
      { say: 'Gupta ji ka kitna baaki hai?', expect: /Gupta ji mandir waale ka ₹850 baaki hai/ },
      { say: 'Verma ji ne 100 diye', expect: /Verma ji school ke paas se ₹100 mile, cash\. Sahi hai\?/ },
      { say: 'haan', expect: /Likh diya/ },
      { say: '2 kilo cheeni biki, cash me', expect: /^Cash bikri\. Cheeni 2 kg\. ₹90 ka bill, poora cash se mila\. Sahi hai\?/ },
      { say: 'haan', expect: /Cash bikri ₹90/ },
    ],
    balances: { [GUPTA]: 850, [VERMA]: -100, [BLOCK]: 1060, [DAIRY]: 300 },
  },
  {
    name: 'memory: "inme se sabse kam", then "aur sabse zyada?"',
    turns: [
      { say: 'Kiska kitna baaki hai?', expect: /Sharma ji 2 number block waale ₹1,060, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\./ },
      { say: 'Inme se sabse kam kiska hai?', expect: /Sabse kam Sharma ji dairy waale ka baaki hai: ₹300\./ },
      { say: 'Aur sabse zyada?', expect: /Sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060\./ },
    ],
  },
  {
    name: 'memory: the person changes with "aur Gupta ji ka?", then "unka" follows the new person',
    turns: [
      { say: 'Dairy waale Sharma ji ka pichla bill kya tha?', expect: /Sharma ji dairy waale ne 29 Nov ko ₹45 ka saaman liya/ },
      { say: 'Aur Gupta ji ka?', expect: /Gupta ji mandir waale ne 30 Nov ko ₹135 ka saaman liya/ },
      { say: 'Unka kitna baaki hai?', expect: /Gupta ji mandir waale ka ₹850 baaki hai/ },
    ],
  },
  {
    name: 'memory: "aur pichle mahine?" after this month\'s sales',
    turns: [
      { say: 'Is mahine kitni sale hui?', expect: /November mein ₹3,230 ki sale hui, 8 bill\./ },
      { say: 'Aur pichle mahine?', expect: /October mein ₹1,305 ki sale hui, 4 bill\./ },
    ],
  },

  // ---- More memory, found by trying natural follow-ups after a complaint that memory was weak (2026-11-30) ----
  {
    name: 'memory: "aur ek Surf bhi likh do" right after a customer\'s bill is the same khata',
    turns: [
      { say: 'Verma ji ko 2 kilo cheeni, udhaar', expect: /Verma ji school ke paas\. Cheeni 2 kg\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'haan', expect: /Verma ji ka kul baaki ₹90/ },
      { say: 'Aur ek Surf bhi likh do', expect: /^Verma ji school ke paas\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'haan', expect: /Verma ji ka kul baaki ₹180/ },
    ],
    balances: { [VERMA]: 180 },
  },
  {
    name: 'memory (spoken): "और एक Surf भी लिख दो"',
    turns: [
      { say: 'वर्मा जी को 2 किलो चीनी, उधार।', expect: /₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Verma ji ka kul baaki ₹90/ },
      { say: 'और एक Surf भी लिख दो।', expect: /^Verma ji school ke paas\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/ },
      { say: 'हाँ', expect: /Verma ji ka kul baaki ₹180/ },
    ],
    balances: { [VERMA]: 180 },
  },
  {
    name: 'memory: a second payment "aur 100 aur diye unhone", then "ab kitna bacha?"',
    turns: [
      { say: 'Gupta ji ne 200 diye', expect: /Gupta ji mandir waale se ₹200 mile/ },
      { say: 'haan', expect: /Ab ₹650 baaki/ },
      { say: 'Aur 100 aur diye unhone', expect: /^Gupta ji mandir waale se ₹100 mile, cash\. Sahi hai\?/ },
      { say: 'haan', expect: /Ab ₹550 baaki/ },
      { say: 'Ab kitna bacha?', expect: /Gupta ji mandir waale ka ₹550 baaki hai/ },
    ],
    balances: { [GUPTA]: 550 },
  },
  {
    name: 'memory: "aur uske baad kaun hai?" after the top one, then "uska phone number kya hai?"',
    turns: [
      { say: 'Sabse zyada udhaar kiska hai?', expect: /Sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060\./ },
      { say: 'Uska phone number kya hai?', expect: /Sharma ji 2 number block waale ka number 98765 43210 hai\./ },
      { say: 'Aur uske baad kaun hai?', expect: /Sabse zyada baaki: Sharma ji 2 number block waale ₹1,060, Gupta ji mandir waale ₹850\./ },
    ],
  },
  {
    name: 'memory: today\'s sale, "usme se udhaar kitna tha?", "aur cash kitna aaya?"',
    turns: [
      { say: 'Aaj kitni sale hui?', expect: /Aaj ₹565 ki sale hui, 3 bill\./ },
      { say: 'Usme se udhaar kitna tha?', expect: /Aaj ₹90 ka saaman udhaar gaya/ },
      { say: 'Aur cash kitna aaya?', expect: /Aaj ₹475 aaya \(cash ₹315, UPI ₹160\) aur ₹90 udhaar gaya\./ },
    ],
  },
  {
    name: 'memory: a khata is opened, then three "inka / inko / inhone" questions',
    turns: [
      { say: 'Sharma ji dairy waale ka hisaab dikhao', expect: /Sharma ji dairy waale ka hisaab/ },
      { say: 'Inka last payment kab tha?', expect: /Sharma ji dairy waale ne abhi tak koi payment nahi kiya/ },
      { say: 'Inko reminder bhej do', expect: /Sharma ji ka udhaar bill taiyaar hai/ },
      { say: 'Inhone pichle mahine kya liya tha?', expect: /Sharma ji dairy waale ne October mein (1 baar saaman liya, kul ₹210|₹210 ka saaman liya, 1 bill)\./ },
    ],
  },
  {
    name: 'memory (spoken, from the live link): "और November में कितना लिया है इनने?" is about the customer just discussed',
    turns: [
      { say: 'डेयरी वाले शर्मा जी का कितना बाकी है?', expect: /Sharma ji dairy waale ka ₹300 baaki hai/ },
      { say: 'और November में कितना लिया है इनने?', expect: /^Sharma ji dairy waale ne November mein ₹\S+ ka saaman/ },
      { say: 'और October में?', expect: /^Sharma ji dairy waale ne October mein ₹\S+ ka saaman/ },
    ],
  },
  {
    name: 'memory must not leak: after a shop-wide question, "aur ek Surf bhi bika" is not an older customer\'s',
    turns: [
      { say: 'Gupta ji ka kitna baaki hai?', expect: /Gupta ji mandir waale ka ₹850 baaki hai/ },
      { say: 'Kiska kitna baaki hai?', expect: /Sharma ji 2 number block waale ₹1,060/ },
      { say: 'Aur ek Surf bhi bika, cash me', expect: /^Cash bikri\. Surf 1 packet\. ₹90 ka bill, poora cash se mila/ },
    ],
    balances: { [GUPTA]: 850 },
  },
];
