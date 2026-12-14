// Talks to our server (AI proxy + database). The Gemini key is NOT in the app: it stays on the server.
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { File } from 'expo-file-system';

// On a phone, the server runs on the laptop that serves the app.
const HOST = Platform.OS === 'web' ? 'localhost' : Constants.expoConfig?.hostUri?.split(':')[0];
const API = `http://${HOST}:4000/api`;
const APP_TOKEN = process.env.EXPO_PUBLIC_APP_TOKEN || '';
const HEADERS = { 'Content-Type': 'application/json', ...(APP_TOKEN && { 'x-app-token': APP_TOKEN }) };
// Tier 0 = fast model, tier 1 = fallback. The real model names are pinned in the server's .env.local.
const TIERS = [0, 1];
const TIMEOUT = 30000; // if a model does not answer in 30 seconds, move to the next one

export const SAMPLE_TEXT =
  'Sample data: Patient discharged after 2-day observation for mild community-acquired pneumonia (right lower lobe). Chest X-ray shows resolving infiltrate. Prescribed Amoxicillin 500 mg TID x 5 days and Acetaminophen 500 mg every 6 hours PRN fever. Follow up with PCP in 7 days. WBC count 9.4 x 10^9/L (within normal range). Oxygen saturation 97% on room air. Repeat chest X-ray in 6 weeks. Complete the full antibiotic course even if symptoms improve. Return for care if fever exceeds 101°F or breathing worsens.';

const SECTIONS = [
  ['warnings', 'Warnings'],
  ['condition', 'Condition'],
  ['findings', 'Findings'],
  ['medicines', 'Medicines'],
  ['followUp', 'Follow-up'],
  ['keyPoints', 'Key points'],
];

// General rules (used by the first pass and by the review pass).
// The AI fills FIELDS; the code builds the final sentences, so the format is always the same.
const RULES =
  'RULES. Use only what the document says: no outside knowledge, no guessing, no advice, and no judging results as normal or abnormal unless the document says so. ' +
  'Copy numbers, units, doses, dates, durations and names exactly as written; never round, convert or complete them. ' +
  'Completeness: every diagnosis, test result, reported symptom, medicine, appointment, instruction and warning in the document must appear exactly once. ' +
  'Fields: condition = the diagnoses only, keeping the words that describe them in the document (such as "newly diagnosed", "mild", "chronic"). ' +
  'findings = each test result or measurement as name + result; keep the test name exactly as written in the document (do not expand abbreviations); never put the reason or type of the visit here. ' +
  'symptoms = only symptoms the patient HAS, in plain words. negatives = things the document says the patient does NOT have or that were ruled out (for example "no fever", "denies chest pain"), each written as a short phrase that keeps the negation, such as "No fever"; never put a negated symptom in symptoms. ' +
  'medicines = one object per medicine with name, dose, frequency, duration; use an empty string for a part the document does not state; put nothing else in these fields (no words like started, continue or no change), except that a limit belonging to this medicine (such as "maximum 4 g per day") goes in its frequency field inside round brackets and never alone as an instruction; keep each abbreviation exactly as written in the document and put its plain-word meaning in square brackets right after it, for example "OD [once daily]"; never use a comma inside any field (use "and" or round brackets instead). ' +
  'followUp = each appointment or repeat test as what + when (empty string if no time is stated); copy the time words exactly as written, for example "in 4 weeks". ' +
  'instructions = advice and instructions that are not warnings, each written as a short complete sentence that names what it applies to (for example "Advised to reduce salt intake", "Started Amlodipine", "No changes to Metformin"), including medicine status (started, stopped, continue, dose changed, no changes) when the document says so; never write a bare fragment such as "maximum 4 g per day" without saying what it belongs to. ' +
  'warnings = each group of warning signs as action (what the document says to do, copying its words, for example "Seek urgent care") + signs (the list of signs). ' +
  'If the document gives two different values for the same thing, write both in the same field exactly as written and add "(unclear in the document)". If part of the document is unreadable, skip it. ' +
  'Never repeat the same fact in two places. Use short, plain words. A field with no information is an empty list.';

const PROMPT = 'Summarize this medical document for a patient. ' + RULES;

const REVIEW =
  'You are a strict reviewer. Below is a medical document and a DRAFT summary of it. Check the draft against the document item by item and return the corrected FULL summary. ' +
  '1) Remove or fix anything in the draft that the document does not state, or that changed a number, unit, dose, date, duration or name. ' +
  '2) Add anything the document states that the draft is missing: every diagnosis, test result, symptom, medicine, appointment, and every instruction or warning (a warning must keep its action). ' +
  '3) Fix items that are in the wrong section or the wrong format, and remove duplicates. Make sure nothing the document says is absent ("no X", "denies X", "negative for X") is written as if it were present. ' +
  '4) If the draft is already correct, return it unchanged. Never add anything that is not in the document. ';

const ASK_RULES =
  'You answer questions about ONE medical document (a student demo with sample data). ' +
  'Answer only from the document. If the answer is not in it, say exactly: "This is not mentioned in the document." ' +
  'Use short, simple words. Keep numbers and doses exactly as written. ' +
  'Never diagnose, and never tell the user to start, stop or change a medicine: for decisions, tell them to ask their doctor. ' +
  'Reply in the language of the question.';

// ---------- Gemini (through our server) ----------
async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Sends one request. If a model fails or is too slow, it tries the next one.
async function callGemini({ contents, system, schema }) {
  const generationConfig = schema ? { responseMimeType: 'application/json', responseSchema: schema } : {};
  const payload = { contents, generationConfig, ...(system && { systemInstruction: { parts: [{ text: system }] } }) };
  let lastError = new Error('The AI is not available. Try again.');

  for (const tier of TIERS) {
    let response, data;
    try {
      response = await fetchWithTimeout(`${API}/ai`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ tier, payload }) });
      data = await response.json();
    } catch (e) {
      lastError = new Error(e.name === 'AbortError' ? 'The AI took too long. Try again.' : 'Cannot reach the server. Start it with: node server.js');
      if (e.name !== 'AbortError') break; // server is off: the next model will fail the same way
      continue;
    }
    if (response.ok) {
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
      if (text) return text;
      lastError = new Error('The AI returned an empty answer. Try again.');
      continue;
    }
    lastError = new Error(data.error?.message || (typeof data.error === 'string' ? data.error : '') || `Request failed (${response.status})`);
    if ([400, 401, 403, 413].includes(response.status)) break; // a bad key, token or file will fail on every model
  }
  throw lastError;
}

// The parts of a request that hold the document: its text, or every page of a PDF or photo set.
function mediaParts(source) {
  if (source.text) return [{ text: `Document:\n${source.text}` }];
  return (source.pages || [source.data]).map((data) => ({ inline_data: { mime_type: source.mime, data } }));
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function summarySchema() {
  const str = { type: 'STRING' };
  const list = { type: 'ARRAY', items: str };
  const obj = (props) => ({ type: 'OBJECT', properties: props, required: Object.keys(props) });
  return obj({
    condition: list,
    findings: { type: 'ARRAY', items: obj({ name: str, result: str }) },
    symptoms: list,
    negatives: list,
    medicines: { type: 'ARRAY', items: obj({ name: str, dose: str, frequency: str, duration: str }) },
    followUp: { type: 'ARRAY', items: obj({ what: str, when: str }) },
    instructions: list,
    warnings: { type: 'ARRAY', items: obj({ action: str, signs: list }) },
  });
}

function parseSummary(answer) {
  let result;
  try {
    result = JSON.parse(answer);
  } catch {
    throw new Error('Could not read the AI answer. Try again.');
  }
  if (!result || typeof result !== 'object') throw new Error('Could not read the AI answer. Try again.');
  return result;
}

// Numbers that are in the original text but not in the summary (the reviewer decides if they matter).
function missingNumbers(text, summary) {
  const have = new Set(JSON.stringify(summary).match(/\d+(?:[.,]\d+)?/g) || []);
  const found = [...new Set(text.match(/\d+(?:[.,]\d+)?/g) || [])];
  return found.filter((n) => !have.has(n)).slice(0, 25);
}

// True when an instruction only says a medicine line again (same dose, nothing new).
function repeatsMedicine(instruction, medicines) {
  const words = (t) => t.toLowerCase().match(/[\p{L}\p{N}.]+/gu)?.map((w) => w.replace(/\.+$/, '')) || [];
  const filler = ['patient', 'the', 'continue', 'continues', 'start', 'started', 'take', 'taking', 'on', 'to'];
  const said = words(instruction).filter((w) => !filler.includes(w));
  if (!said.some((w) => /\d/.test(w))) return false; // keep short notes such as "Started Amlodipine"
  return medicines.some((line) => {
    const known = new Set(words(line));
    return said.every((w) => known.has(w));
  });
}

// Builds the final sentences from the fields, then removes empty and repeated items.
function finish(raw) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const list = (v) => (Array.isArray(v) ? v : []);
  const NM = 'not mentioned';
  const nc = (v) => text(v).replace(/\s*,\s*/g, '; '); // a comma inside a field would break the three-part medicine card
  const parts = {
    condition: list(raw.condition).map(text),
    findings: [
      ...list(raw.findings).map((f) => (text(f?.name) && text(f?.result) ? `${text(f.name)}: ${text(f.result)}` : text(f?.name) || text(f?.result))),
      ...list(raw.symptoms).map(text).filter(Boolean).map((x) => `Symptom: ${x}`),
      ...list(raw.negatives).map(text).filter(Boolean),
    ],
    medicines: list(raw.medicines)
      .filter((m) => text(m?.name))
      .map((m) => `${text(m.name)}: ${nc(m.dose) || NM}, ${nc(m.frequency) || NM}, ${nc(m.duration) || NM}`),
    followUp: list(raw.followUp)
      .filter((f) => text(f?.what))
      .map((f) => (text(f.when) ? `${text(f.what)}: ${text(f.when)}` : text(f.what))),
    warnings: list(raw.warnings).map((w) => {
      const signs = list(w?.signs).map(text).filter(Boolean);
      return signs.length ? `${text(w?.action) || 'Warning'}: ${signs.join(', ')}` : '';
    }),
    keyPoints: list(raw.instructions).map(text),
  };
  parts.keyPoints = parts.keyPoints.filter((i) => !repeatsMedicine(i, parts.medicines));
  const seen = new Set();
  return SECTIONS.map(([key, title]) => {
    const items = parts[key].filter((i) => {
      const k = i.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { title, items: items.length ? items : ['Not mentioned in the document'] };
  }).filter((s) => s.title !== 'Warnings' || s.items[0] !== 'Not mentioned in the document'); // show warnings only when there are some
}

// Returns the summary and the original right away. `saved` is a promise that resolves later,
// so the person does not wait for the database to see the summary.
export async function summarize(text, file) {
  const parts = [{ text: PROMPT }];
  let source;
  if (file?.pages) {
    file.pages.forEach((data) => parts.push({ inline_data: { mime_type: 'image/jpeg', data } }));
    source = { mime: 'image/jpeg', data: file.pages[0], pages: file.pages };
  } else if (file) {
    const mime = file.mime || 'application/pdf'; // photos come with base64 already
    const raw = file.base64 || (Platform.OS === 'web' ? await toBase64(await (await fetch(file.uri)).blob()) : await new File(file.uri).base64());
    const data = raw.replace(/^data:[^,]*,/, ''); // the web picker adds a 'data:...;base64,' prefix
    parts.push({ inline_data: { mime_type: mime, data } });
    source = { mime, data };
  } else {
    parts.push({ text });
    source = { text };
  }

  const schema = summarySchema();
  const draft = parseSummary(await callGemini({ contents: [{ parts }], schema }));

  // Second pass: the AI checks the draft against the document, removes invented items and adds missing ones.
  let result = draft;
  try {
    const missing = source.text ? missingNumbers(source.text, draft) : [];
    const note = missing.length ? `\nNumbers that appear in the document but not in the draft (add them only if they belong in the summary): ${missing.join(', ')}.` : '';
    const reviewed = await callGemini({
      contents: [{ parts: [{ text: `${REVIEW}${RULES}${note}\n\nDRAFT SUMMARY:\n${JSON.stringify(draft)}` }, ...mediaParts(source)] }],
      schema,
    });
    result = parseSummary(reviewed);
  } catch {
    result = draft; // if the review fails, the first summary is still shown
  }
  const summary = finish(result);

  const name = file ? file.name : 'Pasted text';
  const stored = source.pages && source.pages.length > 1 ? 'images:' + JSON.stringify(source.pages) : source.data ? (source.mime.startsWith('image/') ? 'image:' : '') + source.data : null;
  const saved = save({ name, original: source.text || null, pdf: stored, summary });
  return { summary, source, saved };
}

// Chat about the document. `history` is the earlier messages: [{ role: 'user' | 'ai', text }].
export async function askDocument(source, question, history = []) {
  const contents = [
    { role: 'user', parts: [...mediaParts(source), { text: 'This is the document. Answer my next questions from it.' }] },
    { role: 'model', parts: [{ text: 'Understood. Ask me anything about this document.' }] },
    ...history.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] })),
    { role: 'user', parts: [{ text: question }] },
  ];
  return (await callGemini({ contents, system: ASK_RULES })).trim();
}

// Translated version of the summary (same sections, same order).
export async function translate(summary, language = 'Arabic') {
  const input = summary.map(({ title, items }) => ({ title, items }));
  const answer = await callGemini({
    contents: [
      {
        parts: [
          {
            text:
              `Translate this medical summary to simple ${language}. Keep the same number and order of sections and items. ` +
              'Keep numbers and doses exactly as written, and keep medicine names in English.\n' +
              JSON.stringify(input),
          },
        ],
      },
    ],
    schema: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { title: { type: 'STRING' }, items: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['title', 'items'] },
    },
  });
  let result;
  try {
    result = JSON.parse(answer);
  } catch {
    throw new Error('Translation failed. Try again.');
  }
  if (result.length !== summary.length) throw new Error('Translation failed. Try again.');
  return result;
}

// Reads the text of a PDF or photo, so the summary can be compared with it.
export async function extractText(source) {
  const answer = await callGemini({
    contents: [
      {
        parts: [
          { text: 'Copy all the text of this document exactly as written, in reading order. Do not summarize, translate, correct or add anything. Output only the text.' },
          ...mediaParts(source),
        ],
      },
    ],
  });
  return answer.trim();
}

// Questions made from the document itself (shown in the Ask tab).
export async function suggestQuestions(source) {
  const answer = await callGemini({
    contents: [
      {
        parts: [
          { text: 'Write 5 short questions (under 10 words each) that a patient could ask about this medical document, and that the document can answer. Output a JSON array of strings.' },
          ...mediaParts(source),
        ],
      },
    ],
    schema: { type: 'ARRAY', items: { type: 'STRING' } },
  });
  try {
    const list = JSON.parse(answer);
    return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q.trim()).slice(0, 5) : [];
  } catch {
    return [];
  }
}

// Compares two summaries of the same patient (older = before, newer = after). Uses only the two texts.
export async function compareDocuments(before, after) {
  const list = { type: 'ARRAY', items: { type: 'STRING' } };
  const answer = await callGemini({
    contents: [
      {
        parts: [
          {
            text:
              'Compare two medical summaries of the same patient. Use only what is written in them. Do not give medical advice or judgments. ' +
              'Write short items. overall: two sentences. improved: values or findings that moved in a better direction according to the text. ' +
              'needsAttention: items that got worse or need follow-up according to the text. changed: other differences. unchanged: items that are the same. ' +
              'Keep numbers and doses exactly as written. Leave a list empty if nothing fits.\n\n' +
              `EARLIER SUMMARY:\n${JSON.stringify(before)}\n\nLATER SUMMARY:\n${JSON.stringify(after)}`,
          },
        ],
      },
    ],
    schema: {
      type: 'OBJECT',
      properties: { overall: { type: 'STRING' }, improved: list, needsAttention: list, changed: list, unchanged: list },
      required: ['overall', 'improved', 'needsAttention', 'changed', 'unchanged'],
    },
  });
  try {
    return JSON.parse(answer);
  } catch {
    throw new Error('Could not read the AI answer. Try again.');
  }
}

// Plain Arabic meaning of the medical words in a summary. General knowledge, shown apart from the summary.
export async function explainTerms(summary) {
  const text = summary.flatMap((s) => s.items).filter((i) => !/^not mentioned/i.test(i)).join('\n');
  const answer = await callGemini({
    contents: [
      {
        parts: [
          {
            text:
              'From this medical summary, pick the medical words and abbreviations a patient may not understand (at most 8). ' +
              'term = copied exactly as written in the summary. meaning = one or two short sentences in simple Arabic saying what the word means in general. ' +
              'No advice, no diagnosis, and do not judge any result.\n\n' +
              text,
          },
        ],
      },
    ],
    schema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { term: { type: 'STRING' }, meaning: { type: 'STRING' } }, required: ['term', 'meaning'] } },
  });
  let list;
  try {
    list = JSON.parse(answer);
  } catch {
    throw new Error('Could not read the AI answer. Try again.');
  }
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((t) => {
    const key = typeof t?.term === 'string' ? t.term.trim().toLowerCase() : '';
    if (!key || !t.meaning || seen.has(key) || !text.toLowerCase().includes(key)) return false; // only words that are in the summary
    seen.add(key);
    return true;
  });
}

// Checks each summary item against the original text. No AI call, so it is instant.
// status: ok = found, partial = partly found, check = please check, none = not mentioned.
// It checks WORDS, not meaning: it is a quick helper, not a proof. Numbers must match exactly,
// word pairs are checked (so a changed order is noticed), and a "no/not/without" that the original lacks is flagged.
const NEGATORS = ['no', 'not', 'without', 'never', 'none', 'denies', 'avoid'];
const SRC_NEGATORS = ['no', 'not', 'without', 'never', 'none', 'denies', 'denied', 'negative', 'absent', 'nor'];
export function compare(summary, text) {
  const norm = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}.%/]+/gu, ' ').replace(/\.(?=\s|$)/g, '').trim();
  const words = (t) => norm(t).split(' ').filter(Boolean);
  const srcWords = words(text);
  const srcSet = new Set(srcWords);
  const srcPairs = new Set(srcWords.slice(1).map((w, i) => `${srcWords[i]} ${w}`));
  return summary.map(({ title, items }) => ({
    title,
    items: items.map((item) => {
      if (/^not mentioned/i.test(item)) return { item, status: 'none' };
      let body = item.replace(/\(?unclear in the document\)?/gi, '').replace(/\[[^\]]*\]/g, '').replace(/^symptom:\s*/i, '');
      if (title === 'Medicines') body = body.replace(/not mentioned( in the document)?/gi, ''); // a missing dose part is allowed only in medicines
      const all = words(body);
      const tokens = all.filter((w) => w.length >= 3 || /\d/.test(w));
      if (!tokens.length) return { item, status: 'none' };
      const numbers = tokens.filter((w) => /\d/.test(w));
      const numbersOk = numbers.every((n) => srcSet.has(n)); // exact word, so "5" does not match "500"
      const negationOk = !all.some((w) => NEGATORS.includes(w) && !srcSet.has(w));
      // Inverted meaning: the item says something is present, but the original only ever mentions it with "no/denies/without".
      const alpha = tokens.filter((w) => !/\d/.test(w) && w.length >= 4);
      const itemNegated = all.some((w) => NEGATORS.includes(w));
      const absentCount = itemNegated ? 0 : alpha.filter((w) => {
        const at = srcWords.map((x, i) => (x === w ? i : -1)).filter((i) => i >= 0);
        return at.length > 0 && at.every((i) => srcWords.slice(Math.max(0, i - 3), i).some((p) => SRC_NEGATORS.includes(p)));
      }).length;
      const inverted = alpha.length > 0 && absentCount >= Math.ceil(alpha.length / 2);
      const single = tokens.filter((w) => srcSet.has(w)).length / tokens.length;
      const pairs = all.slice(1).map((w, i) => `${all[i]} ${w}`);
      const double = pairs.length ? pairs.filter((p) => srcPairs.has(p)).length / pairs.length : single;
      const score = 0.6 * single + 0.4 * double;
      const status = !numbersOk || !negationOk || inverted ? 'check' : score >= 0.75 ? 'ok' : score >= 0.4 ? 'partial' : 'check';
      return { item, status };
    }),
  }));
}

// ---------- Database (through server.js) ----------
async function save(document) {
  try {
    const response = await fetch(`${API}/docs`, { method: 'POST', headers: HEADERS, body: JSON.stringify(document) });
    return response.ok;
  } catch {
    return false;
  }
}

// No id: the list of saved documents. With an id: one document { id, name, created, notes, summary, source }.
export async function getDocuments(id) {
  const response = await fetch(`${API}/docs${id ? `/${id}` : ''}`, { headers: HEADERS });
  if (!response.ok) throw new Error('Cannot reach the database.');
  return response.json();
}

export async function deleteDocument(id) {
  const response = await fetch(`${API}/docs/${id}`, { method: 'DELETE', headers: HEADERS });
  if (!response.ok) throw new Error('Could not delete.');
}
