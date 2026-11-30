Build BolKhata, a voice-first udhaar (credit) ledger PWA (mobile portrait) for Indian kirana shopkeepers.

1. USERS
Kirana owners in tier-2/3 North India. Hands busy, shop noisy, internet patchy. They speak Hinglish: Hindi with English brands and numbers ("Surf", "one-eighty"), in Bhojpuri, Haryanvi, Marwari or Punjabi accents, with kirana number words (paav, dedh, dhai, sava). Many customers cannot read, so replies and bills are also audio. Screen text: large Roman Hinglish.

2. VOICE FLOW, STEP BY STEP
One rule for every step: the app listens only while the big mic button is held. No open mic, no silence detection, so other voices can never create or confirm an entry. Nothing saves without confirmation.

A. Sale
Says: "Woh 2 number block waale Sharma ji, 3 kilo cheeni, nahi 2 kilo, aur ek Surf, udhaar."
Shows: "Samajh raha hoon…", then a draft card: "Sharma ji (2 number block), Cheeni 2 kg ₹90, Surf 1 ₹90, UDHAAR ₹180", with HAAN and NAHI buttons.
Speaks: "Sharma ji block 2 waale. 2 kilo cheeni aur ek Surf. 180 rupaye udhaar. Sahi hai?"

B. Confirm (hold and speak, or tap)
Says: "Haan", "theek hai" or "sahi hai".
Speaks: "Likh diya. Sharma ji ka kul baaki 1,240." (saved)
Says: "Nahi, Surf do the".
Shows: only that field changed and the total recalculated; reads the card again.
Says: "Nahi" or "cancel".
Speaks: "Theek hai, hata diya." (discarded)

C. Payment
Says: "Sharma ji ne 500 diye, UPI se."
Speaks: "Kaunse Sharma ji? Block 2 waale ya dairy waale?" (two exist)
Shows: two chips.
Says: "Block 2 waale".
Speaks: "Sharma ji block 2 waale se 500 rupaye mile, UPI. Sahi hai?"
Says: "Haan".
Speaks: "Likh diya. Ab 740 baaki."

D. New customer
Says: "Pinky ke papa, ek Surf, udhaar."
Speaks: "Pinky ke papa naye customer hain. Jod doon?"
Says: "Haan".
Shows: the new customer added, then the sale card.

E. Question
Says: "Kiska kitna baaki hai?"
Speaks: "Sharma ji block 2 waale 740, dairy waale 300."
Shows: everyone's balance.

F. Dispute
Says: "Sharma ji ka hisaab dikhao."
Shows: their khata; every entry has ▶ to play its original recording.

G. Month-end bill
Says: "November ka bill bhejo" (or opens the app on the 1st).
Speaks: "November ke bill 2 logon ko bhejoon?"
Says: "Haan".
Sends: every customer with dues gets a WhatsApp message: "Gupta Kirana, November: pichla 1,060, saaman 180, diye 500, baaki 740", with a "Bill suniye" link to a page that lists the items and plays that line as audio. Dues carry forward.

3. WHEN THINGS GO WRONG
Noise: no customer, item or amount heard → speaks "Awaaz saaf nahi aayi. Phone paas laake phir boliye", shows what it heard, saves nothing.
Accents, misheard names: Wispr Flow gets the shop's names and items as dictionary words; code then fuzzy-matches (Fuse.js) against them. Score ≥ 0.8: use it ("sarf" → Surf). 0.5–0.8: "Sharma ji ya Verma ji?" with chips. Lower: step D.
Mixed languages: "dedh sau" = 150, "paav" = 250 g, "one-eighty" = 180.
Misheard amounts: spoken total differs from rate-list total → "Rate se 180 banta hai, aapne 150 bola. Kaunsa rakhoon?"
Unclear confirmation: only yes-words save. Otherwise "Haan ya nahi?" once, then the card waits on Home as "Pending".
Wrong entry: "Pichli entry hatao" → confirm → reversing entry.
Offline or API error: recording kept locally and retried automatically. Speaks "Net nahi hai, recording rakh li hai."
WhatsApp failure: that bill card shows "Nahi gaya" with a retry button.

4. BUILD DETAILS
React, Vite, TypeScript, Tailwind. IndexedDB via Dexie. Money in integer paise; balance = sum of entries.
Record 16 kHz mono WAV while held (max 25 s); the clip is stored with the entry and sent to speech-to-text.
Server functions (keys in env vars):
/stt: Wispr Flow POST platform-api.wisprflow.ai/api/v1/dash/api, Bearer API key, body {audio: base64 WAV, language: ["hi","en"], context: {dictionary_context: [names, aliases, items]}}.
/parse: Claude claude-haiku-5-5, JSON-schema structured output, no temperature parameter. Input: transcript, customer and item names, current draft. Output: {intent: sale|payment|confirm|deny|correction|query|show_khata|undo|bill|unclear, customer_phrase (Roman script), items[{name, qty, unit}], amount, mode, correction{field, value}}. It applies self-corrections, converts number words to digits, never guesses.
/tts: Sarvam POST api.sarvam.ai/text-to-speech (bulbul:v3, hi-IN).
/send-bills: WhatsApp Cloud API template message per customer. Env: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE. Stores each bill and its audio for the /bill/{id} page. Empty env vars = demo mode: nothing is sent, cards say "Demo".
The model only extracts; matching, prices, totals and balances are code. Replies are fixed code templates, in Devanagari for TTS.
Seed: "Gupta Kirana"; Sharma ji ("2 number block waale", owes 1,060), Sharma ji ("dairy waale", 300), Verma ji (0), each with a phone number; cheeni ₹45/kg, Surf ₹90.
Done when flows A to C run on Android Chrome, ending at balance 740, and G works in demo mode.
