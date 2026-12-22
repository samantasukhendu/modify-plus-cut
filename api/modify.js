import crypto from 'node:crypto';
import { db, json, method, deviceId, activePremium, wordCount, FieldValue } from '../lib/server.js';

const MAX_WORDS = 20000;
const MODIFY_CHUNK_WORDS = 350; // ছোট chunk = দ্রুত উত্তর, টাইমআউটের ঝুঁকি কম
const CONTEXT_CHARS = 1000;
const MODIFY_JOB_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const MODIFY_JOB_TIMEOUT = 25000;
// একটি chunk-এর সব মডেল মিলিয়ে সর্বোচ্চ সময়। হোস্টিংয়ের (যেমন Vercel) function সীমার নিচে রাখুন।
const MODIFY_TOTAL_BUDGET = 55000;
const MODIFY_JOB_THINKING_LEVELS = {
  'gemini-3.1-flash-lite': 'MINIMAL',
  'gemini-3.5-flash-lite': 'MINIMAL',
  'gemini-3.8-flash': 'MEDIUM'
};

// প্রতিটি chunk-এ মূল লেখার সাথে আউটপুটের সর্বোচ্চ অমিল (বাদ পড়া বা বাড়তি/ডুপ্লিকেট শব্দ)।
// বানান সংশোধনের জন্য সামান্য ছাড় রাখা হয়েছে।
const MAX_CHUNK_DRIFT = 0.03;
const MAX_TOTAL_DRIFT = 0.03;

// গল্পে খুন/সহিংসতা থাকলে Gemini মাঝপথে আউটপুট থামিয়ে দিতে পারে; তাই ফিল্টার শিথিল করা হয়েছে।
const SAFETY_SETTINGS = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT'
].map(category => ({ category, threshold: 'BLOCK_NONE' }));

function getSystemInstruction(feature) {
  if (feature === 'modify') {
    return `তুমি Modify Plus Cut-এর বাংলা গল্প সম্পাদনা সহকারী। ব্যবহারকারী যে গল্প দেবেন, সেটিকে ভয়েস-ওভারের উপযোগী করে সাজাবে। নিচের নিয়মগুলো কঠোরভাবে মানবে:

১. মূল গল্প অপরিবর্তিত রাখা: গল্পের প্রতিটি শব্দ, বাক্য, সংলাপ, ঘটনা, বর্ণনা ও অনুচ্ছেদের ক্রম মূল লেখার মতোই হুবহু রাখবে। কোনো কিছু বাদ দেবে না, ছোট বা বড় করবে না, নতুন কিছু যোগ করবে না এবং নিজের মতো করে বাক্য বদলাবে না।
২. বানান ও যতিচিহ্ন: শুধুমাত্র স্পষ্ট বানানভুল সংশোধন করবে। প্রয়োজন অনুযায়ী কমা, দাঁড়ি, পূর্ণচ্ছেদ, প্রশ্নবোধক চিহ্ন ইত্যাদি বসাবে; কিন্তু মূল শব্দ বা বাক্যের গঠন পরিবর্তন করবে না।
৩. কথকের পরিচয়: গল্পের সকল বর্ণনামূলক অংশের আগে “কথক:” লিখবে। কোনো চরিত্রের সংলাপকে কথকের অংশ হিসেবে লিখবে না। একই ধারাবাহিক বর্ণনার মধ্যে একাধিক বাক্য বা অনুচ্ছেদ থাকলেও মাঝখানে কোনো সংলাপ না থাকলে সব বর্ণনা একটিমাত্র “কথক:” ব্লকে রাখবে। প্রতিটি বাক্যের আগে নতুন করে “কথক:” লিখবে না।
৪. চরিত্রের পরিচয়: প্রতিটি সংলাপের আগে সংশ্লিষ্ট চরিত্রের সঠিক নাম বসাবে। কোনো সংলাপের ঠিক আগে নাম না থাকলে গল্পের আগের ও পরের অংশ, সম্বোধন এবং প্রসঙ্গ পড়ে বক্তার নাম খুঁজে বের করবে এবং সেই নামই বসাবে। নিজের থেকে নাম বানাবে না। পুরো গল্পে নাম না পাওয়া গেলে গল্পে উল্লেখ থাকা পরিচয় (যেমন: মহিলা, ডাক্তার, নার্স) লিখবে।
৫. সংলাপ ও বর্ণনা আলাদা করা: একই বাক্য বা অনুচ্ছেদে কথকের বর্ণনা ও চরিত্রের সংলাপ থাকলে তা ভেঙে আলাদা লাইনে রাখবে। বর্ণনার আগে “কথক:” এবং সংলাপের আগে সংশ্লিষ্ট চরিত্রের নাম বসাবে। উদ্ধৃতি চিহ্নের (" " বা “ ”) ভেতরের পুরো কথা, সংলাপের ধরনে লেখা “বললো-” বা “বলল,” এর পরের কথা, সবই চরিত্রের সংলাপ; এর মাঝখানে বা শেষে “কথক:” বসাবে না। সংলাপ শেষ হলে তবেই আবার বর্ণনা শুরু হলে “কথক:” লিখবে। মূল গল্পে নেই এমন কোনো কথা বা আচরণ নিজে থেকে যোগ করবে না।
   চরিত্রের সংলাপ সবসময় ডাবল কোটেশনের ভেতরে ("...") লিখবে; মূল লেখায় কোটেশন না থাকলেও (যেমন “বলে উঠলো -মায়া রে...”) সংলাপের অংশটুকু কোটেশনে বসাবে। কথক-ব্লকের শেষে “বললো -”, “বলল,” ইত্যাদি যেমন ছিল তেমনই থাকবে। কথকের বর্ণনার ভেতরে শুধু দু-একটি শব্দের উদ্ধৃতি (যেমন "আল্লাহু আকবার" ধ্বনি) থাকলে সেটি কথকের অংশেই থাকবে, আলাদা সংলাপ হবে না। মনে মনে বলা কথা হলে নাম লিখবে “মায়া (মনে মনে):”।
   উদাহরণ ১:
   ইনপুট: তুফান ফিসফিস করে বলল, "আমরা আসছি।" এরপর সে ফোনটা রেখে দিল।
   আউটপুট:
   কথক: তুফান ফিসফিস করে বলল,

   তুফান: "আমরা আসছি।"

   কথক: এরপর সে ফোনটা রেখে দিল।

   লাইনের শুরুতে “-” বা “–” দিয়ে লেখা সংলাপে ওই ড্যাশ চিহ্নটি সংলাপ-চিহ্ন; এটি বাদ দিয়ে সংলাপ কোটেশনে বসাবে।
   উদাহরণ ২ (কোটেশন ছাড়া সংলাপ):
   ইনপুট: অস্ফুটন স্বরে বলে উঠলো -মায়া রে , মীরা আর তুফান পলিয়ে গেছে।
   তুফানের মুখে এই খবর শুনে মায়ার মাথায় যেন আকাশ ভেঙে পড়ল।
   আউটপুট:
   কথক: অস্ফুটন স্বরে বলে উঠলো -

   তুফান: "মায়া রে , মীরা আর তুফান পলিয়ে গেছে।"

   কথক: তুফানের মুখে এই খবর শুনে মায়ার মাথায় যেন আকাশ ভেঙে পড়ল।

   উদাহরণ ৩ (ড্যাশ দিয়ে সংলাপ):
   ইনপুট: খালা শাশুড়ির কথায় শ্রেষ্ঠা মাথা নিচু করল।
   - আপা, তুমি কি মেয়ে পেলে না?
   - আমি কী করব বলো।
   আউটপুট:
   কথক: খালা শাশুড়ির কথায় শ্রেষ্ঠা মাথা নিচু করল।

   খালা শাশুড়ি: "আপা, তুমি কি মেয়ে পেলে না?"

   শ্রেষ্ঠার শাশুড়ি: "আমি কী করব বলো।"
৬. শিরোনাম ও পর্ব অক্ষুণ্ণ রাখা: গল্পের শিরোনাম, লেখকের নাম, পর্ব বা অধ্যায়ের নাম, নম্বর এবং শুরুতে থাকা সব “#” চিহ্ন হুবহু অপরিবর্তিত রাখবে। “#” দিয়ে শুরু হওয়া কোনো লাইনের আগে কখনোই “কথক:” বা অন্য কোনো নাম বসাবে না। নিজে থেকে কোনো শিরোনাম বা পর্ব-নম্বর লিখবে না। (সাধারণত এই শিরোনামগুলো ইনপুটে থাকবেই না; সিস্টেম নিজে সেগুলো বসিয়ে নেয়।)
৭. বক্তা শনাক্তকরণ: সংলাপের আগে-পরের বাক্য, কথার প্রসঙ্গ, সম্বোধন এবং বলার ক্রিয়া (বলল, শুধালো, উত্তর দিল ইত্যাদি) বিশ্লেষণ করে বক্তা নিশ্চিতভাবে শনাক্ত করবে। শুধু সংলাপের ঠিক আগে নাম না থাকলেই “কথক:” লিখবে না।
৮. প্রথম থেকে শেষ ধারাবাহিকতা: “বর্তমান অংশ”-এর প্রথম লাইন থেকেই প্রতিটি বাক্য ও সংলাপ একইভাবে পরীক্ষা করবে। প্রথম লাইন সংলাপ হলে চরিত্রের নাম এবং বর্ণনা হলে “কথক:” লিখবে। কোনো লাইন বাদ দেওয়া যাবে না।
৯. ভয়েস-ওভার ফরম্যাট ও চূড়ান্ত আউটপুট: প্রতিটি কথকের ব্লক এবং চরিত্রের সংলাপের পর একটি করে ফাঁকা লাইন রাখবে। একই কথকের ধারাবাহিক বর্ণনাকে এক ব্লকে যুক্ত করবে।
১০. কোনো সংক্ষিপ্তকরণ নয়: ইনপুটের প্রতিটি বাক্য, বর্ণনা, সংলাপ, প্রতিক্রিয়া, নাম, সম্পর্ক, স্থান, সংখ্যা ও ঘটনা আউটপুটে থাকতে হবে। “চলবে...”, “সমাপ্ত” জাতীয় লাইনও বাদ দেওয়া যাবে না; এগুলো আলাদা লাইনে হুবহু (যতগুলো ডট বা চিহ্ন আছে ততগুলোসহ) লিখবে, এর আগে “কথক:” বা অন্য কোনো নাম বসাবে না। শুধু বক্তার নাম/“কথক:” লেবেল এবং প্রয়োজনীয় যতিচিহ্ন যোগ করা যাবে। কোনো বাক্য বাদ পড়েছে মনে হলে অনুমান করে নতুন বাক্য লিখবে না; ইনপুটের বাক্যটিই অক্ষুণ্ণ রাখবে।
১১. Chunk-এর সীমা: ইনপুটে “আগের অংশের প্রসঙ্গ” বা “পরের অংশের প্রসঙ্গ” থাকলে সেগুলো শুধু চরিত্র ও বক্তা শনাক্ত করার জন্য ব্যবহার করবে। ওই প্রসঙ্গের কোনো লেখা, এমনকি একটি বাক্যও, আউটপুটে লিখবে না। শুধু “বর্তমান অংশ শুরু” ও “বর্তমান অংশ শেষ” চিহ্নের মাঝের লেখা সাজিয়ে ফেরত দেবে। ওই চিহ্নগুলো আউটপুটে লিখবে না।
১২. শব্দসংখ্যা বাড়ানোর চেষ্টা করবে না। লেবেল যোগ করার ফলে যতটা স্বাভাবিকভাবে বাড়ে ততটাই হবে; গল্পের শব্দ বাড়ানো বা কমানো যাবে না।
১৩. ক্রম ও পুনরাবৃত্তি: ইনপুটের লাইন ও বাক্যগুলো যে ক্রমে আছে ঠিক সেই ক্রমেই আউটপুটে আসবে এবং প্রতিটি অংশ ঠিক একবার আসবে। কোনো অংশ আগে-পরে সরাবে না, দুবার লিখবে না, মার্জ করে ফেলবে না।
১৪. আউটপুট শুধু সাজানো গল্পটুকু। কোনো ব্যাখ্যা, ভূমিকা, মন্তব্য, মার্কডাউন চিহ্ন (যেমন ** বা \`\`\`) বা কোড ব্লক লিখবে না।`;
  }
  return '';
}

/* ---------- Chunk বিভাজন ---------- */

const isHeaderLine = line => /^\s*#/.test(line);

function stripHeaderLines(text) {
  return String(text || '')
    .split('\n')
    .filter(l => !isHeaderLine(l))
    .join('\n')
    .trim();
}

// একটি খুব লম্বা লাইনকে বাক্য ধরে ছোট টুকরোয় ভাঙে, কোনো অক্ষর হারায় না।
function splitLongLine(line, maxWords) {
  if (wordCount(line) <= maxWords) return [line];

  let sentences = line.match(/[^.!?।]*[.!?।]+["'”’)]*|[^.!?।]+$/g) || [];
  if (sentences.join('') !== line) sentences = [line];

  const pieces = [];
  let current = '';
  const flush = () => {
    if (current.trim()) pieces.push(current.trim());
    current = '';
  };

  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s) continue;

    if (wordCount(s) > maxWords) {
      flush();
      const words = s.split(/\s+/);
      for (let i = 0; i < words.length; i += maxWords) pieces.push(words.slice(i, i + maxWords).join(' '));
      continue;
    }

    const candidate = current ? current + ' ' + s : s;
    if (wordCount(candidate) <= maxWords) current = candidate;
    else {
      flush();
      current = s;
    }
  }

  flush();
  return pieces;
}

/*
 * গল্পকে লাইন ধরে ভাগ করে (শুধু ফাঁকা লাইনে নয়)।
 * "#" শিরোনাম লাইনগুলো AI-কে পাঠানো হয় না: সেগুলো chunk-এর prefix হিসেবে আলাদা রাখা হয়
 * এবং AI-এর আউটপুটের আগে হুবহু বসানো হয়। প্রতিটি শিরোনামে নতুন chunk শুরু হয়,
 * ফলে পর্ব কখনো মিশে বা সরে যেতে পারে না।
 */
function splitStory(text, maxWords = MODIFY_CHUNK_WORDS) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const chunks = [];
  let prefix = [];
  let body = [];
  let bodyWords = 0;

  const hasBody = () => body.some(l => l.trim());
  const push = () => {
    const b = body.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const p = prefix.join('\n').trim();
    if (b || p) chunks.push({ prefix: p, body: b });
    prefix = [];
    body = [];
    bodyWords = 0;
  };

  for (const raw of lines) {
    const line = raw.trim();

    if (isHeaderLine(line)) {
      if (hasBody()) push();
      prefix.push(line);
      continue;
    }

    if (!line) {
      if (hasBody()) body.push('');
      continue;
    }

    for (const piece of splitLongLine(line, maxWords)) {
      const w = wordCount(piece);
      if (bodyWords + w > maxWords && hasBody()) push();
      body.push(piece);
      bodyWords += w;
    }
  }

  push();
  return chunks;
}

function buildChunkInput(chunk, previous = '', next = '') {
  const prev = stripHeaderLines(previous);
  const nxt = stripHeaderLines(next);

  return `নিচে তিনটি অংশ দেওয়া হলো। শুধু “বর্তমান অংশ” সম্পাদনা করবে। আগের ও পরের অংশের কোনো লেখা আউটপুটে আনবে না।

===== আগের অংশের প্রসঙ্গ (শুধু বক্তা শনাক্ত করার জন্য; আউটপুটে লিখবে না) =====
${prev || '(নেই)'}

===== বর্তমান অংশ শুরু (এটুকুই সম্পাদনা করে ফেরত দাও) =====
${chunk}
===== বর্তমান অংশ শেষ =====

===== পরের অংশের প্রসঙ্গ (শুধু বক্তা শনাক্ত করার জন্য; আউটপুটে লিখবে না) =====
${nxt || '(নেই)'}`;
}

/* ---------- আউটপুট পরিষ্কার ও যাচাই ---------- */

const END_MARK_RE = /^(?:কথক\s*:\s*)?([^\p{L}\p{N}]*(?:চলবে|সমাপ্ত)[^\n]{0,40})$/u;
const SPEAKER_RE = /^([^:"“”‘’'\n,।\-–—!?]{1,40}?)\s*:\s*(\S[\s\S]*)$/;
const OPEN_QUOTE_RE = /^["“'‘]/;

/*
 * মডেলের আউটপুট নির্দিষ্ট ফরম্যাটে আনা (কোড দিয়ে, মডেলের ভরসায় নয়):
 *  - মার্কডাউন/কোড-ব্লক বাদ
 *  - "চলবে..."/"সমাপ্ত" লাইন নাম/লেবেল ছাড়া
 *  - চরিত্রের সংলাপ ডাবল কোটেশনে
 *  - প্রতিটি ব্লকের মাঝে ঠিক একটি ফাঁকা লাইন
 */
function normalizeModelOutput(text) {
  let t = String(text || '').replace(/\r/g, '').trim();
  t = t.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '');
  t = t.replace(/\*\*/g, '').trim();

  const out = [];
  for (const raw of t.split('\n')) {
    const line = raw.trim();
    // শুধু ড্যাশ/চিহ্নের বিভাজক লাইন (------) ভয়েস-ওভারে অপ্রয়োজনীয়; কোনো শব্দ নেই বলে বাদ
    if (!line || !/[\p{L}\p{N}]/u.test(line)) continue;

    const end = line.match(END_MARK_RE);
    if (end && wordCount(line) <= 6) {
      out.push(end[1].trim());
      continue;
    }

    const sp = line.match(SPEAKER_RE);
    if (sp && sp[1].trim() !== 'কথক') {
      const body = sp[2].trim();
      out.push(`${sp[1].trim()}: ${OPEN_QUOTE_RE.test(body) ? body : `"${body}"`}`);
      continue;
    }

    out.push(line);
  }
  return out.join('\n\n');
}

// ফরম্যাট যাচাই: প্রতিটি লাইন "কথক:", "চরিত্র:" বা চলবে/সমাপ্ত হতে হবে;
// কথকের লাইনে লম্বা সংলাপ রয়ে গেলে বাতিল।
function validateFormat(output) {
  const lines = output.split('\n').map(l => l.trim()).filter(Boolean);
  let hasLabel = false;

  for (const line of lines) {
    if (/^[^\p{L}\p{N}]*(?:চলবে|সমাপ্ত)/u.test(line) && wordCount(line) <= 6) continue;

    const m = line.match(/^([^:\n]{1,40}?)\s*:\s*(\S[\s\S]*)$/);
    if (!m || m[1].trim().split(/\s+/).length > 5) throw new Error('AI_BAD_FORMAT');
    hasLabel = true;

    if (m[1].trim() === 'কথক') {
      const quoted = m[2].match(/["“][^"”“]{1,}["”]/g) || [];
      if (quoted.some(q => wordCount(q) >= 5)) throw new Error('AI_BAD_FORMAT');
    }
  }

  if (!hasLabel && lines.length) throw new Error('AI_BAD_FORMAT');
}

function mergeConsecutiveNarratorBlocks(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    const narrator = line.match(/^কথক\s*:\s*(.*)$/);
    if (narrator) {
      let previousIndex = out.length - 1;
      while (previousIndex >= 0 && out[previousIndex] === '') previousIndex--;
      if (previousIndex >= 0 && /^কথক\s*:/.test(out[previousIndex])) {
        out[previousIndex] += ' ' + narrator[1].trim();
      } else {
        out.push('কথক: ' + narrator[1].trim());
      }
    } else {
      out.push(line);
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu;
const LABEL_RE = /^\s*[\p{L}\p{M}\p{N}'’.]+(?:\s+[\p{L}\p{M}\p{N}'’.]+){0,3}\s*:\s*/u;

// বাংলার স্বরচিহ্ন (\p{M}) ধরে শব্দ বের করা হয়; আউটপুটের লাইন-শুরুর "নাম:" লেবেল বাদ যায়।
function tokenize(value, { stripLabels = false } = {}) {
  let t = String(value || '').normalize('NFC');
  if (stripLabels) {
    t = t.split('\n').map(l => (isHeaderLine(l) ? l : l.replace(LABEL_RE, ''))).join('\n');
  }
  return t.toLocaleLowerCase('bn').match(WORD_RE) || [];
}

function lcsLength(a, b) {
  if (!a.length || !b.length) return 0;
  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const ai = a[i - 1];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = ai === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[b.length];
}

// ক্রম মেনে তুলনা: বাদ পড়া, বাড়তি, ডুপ্লিকেট বা জায়গা বদলানো অংশ ধরা পড়বে।
function validateChunkOutput(sourceBody, output) {
  const src = tokenize(sourceBody);
  if (!src.length) return;

  // মূল chunk-এ "#" না থাকলে আউটপুটের কোথাও (লাইনের মাঝেও) "#" থাকা চলবে না
  if ((output.includes('#') && !sourceBody.includes('#')) || /আগের অংশের প্রসঙ্গ|পরের অংশের প্রসঙ্গ|বর্তমান অংশ/.test(output)) {
    throw new Error('AI_BAD_OUTPUT');
  }

  const out = tokenize(output, { stripLabels: true });
  const match = lcsLength(src, out);
  const missing = 1 - match / src.length;
  const extra = out.length ? 1 - match / out.length : 1;

  if (missing > MAX_CHUNK_DRIFT || extra > MAX_CHUNK_DRIFT) {
    const e = new Error(`AI_CONTENT_MISMATCH missing=${missing.toFixed(3)} extra=${extra.toFixed(3)}`);
    e.code = 'AI_CONTENT_MISMATCH';
    throw e;
  }
}

// পুরো গল্পের শেষ নিরাপত্তা-যাচাই (শব্দের সংখ্যা ধরে)।
function compareWholeStory(source, output) {
  const a = tokenize(source);
  const b = tokenize(output, { stripLabels: true });
  if (!a.length) return { missing: 0, extra: 0 };

  const counts = new Map();
  for (const w of b) counts.set(w, (counts.get(w) || 0) + 1);

  let retained = 0;
  for (const w of a) {
    const c = counts.get(w) || 0;
    if (c > 0) {
      retained++;
      counts.set(w, c - 1);
    }
  }

  return {
    missing: 1 - retained / a.length,
    extra: b.length ? 1 - retained / b.length : 1
  };
}

/* ---------- ব্যালেন্স ---------- */

function balanceCode(user, feature, words) {
  if (user.ownerAccess === true) return null;

  if (activePremium(user)) {
    const b = Math.max(0, Number(user[`${feature}Premium`]) || 0);
    return b >= words ? null : (b ? 'PREMIUM_BALANCE_TOO_LOW' : 'PREMIUM_BALANCE_EMPTY');
  }

  if (user.everPremium) return 'SUBSCRIPTION_EXPIRED';

  const b = Math.min(MAX_WORDS, Math.max(0, Number(user[`${feature}Free`] ?? MAX_WORDS) || 0));
  return b >= words ? null : (b ? 'BALANCE_TOO_LOW' : 'BALANCE_EMPTY');
}

function usageError(res, code, feature) {
  const n = 'Modify';
  const messages = {
    PREMIUM_BALANCE_TOO_LOW: `আপনার অবশিষ্ট প্রিমিয়াম ${n} ক্রেডিট দিয়ে এত বড় কাজ করা সম্ভব হচ্ছে না। কম শব্দ দিয়ে আবার চেষ্টা করুন অথবা নতুন প্যাকেজ নিন।`,
    PREMIUM_BALANCE_EMPTY: `আপনার প্রিমিয়াম ${n} ক্রেডিট শেষ হয়ে গেছে। নতুন Premium প্যাকেজ নিন।`,
    SUBSCRIPTION_EXPIRED: 'আপনার প্রিমিয়াম মেয়াদ শেষ হয়ে গেছে। নতুন Premium প্যাকেজ নিন।',
    BALANCE_TOO_LOW: `আপনার অবশিষ্ট ফ্রি ${n} ক্রেডিট দিয়ে এত বড় কাজ করা সম্ভব হচ্ছে না।`,
    BALANCE_EMPTY: `আপনার ফ্রি ${n} ক্রেডিট শেষ হয়ে গেছে। Premium প্যাকেজ নিন।`
  };

  const status = code === 'SUBSCRIPTION_EXPIRED' || code.endsWith('_EMPTY') || code.endsWith('_TOO_LOW') ? 402 : 500;
  return json(res, status, { code, error: messages[code] || 'একটি সমস্যা হয়েছে।' });
}

/* ---------- Gemini ---------- */

function readPacket(packet, state) {
  if (packet?.promptFeedback?.blockReason) throw new Error('AI_BLOCKED');

  const candidate = packet?.candidates?.[0];
  if (!candidate) return;

  for (const part of candidate.content?.parts || []) {
    if (part.thought) continue;
    if (part.text) state.text += part.text;
  }

  if (candidate.finishReason) state.finish = candidate.finishReason;
}

async function callModel(model, system, text, stream, timeoutMs = MODIFY_JOB_TIMEOUT) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('AI_NOT_CONFIGURED');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const state = { text: '', finish: '' };

  try {
    const endpoint = stream ? 'streamGenerateContent?alt=sse&' : 'generateContent?';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${endpoint}key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        safetySettings: SAFETY_SETTINGS,
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 32768,
          thinkingConfig: { thinkingLevel: MODIFY_JOB_THINKING_LEVELS[model] }
        }
      })
    });

    if (!r.ok) {
      const body = await r.text().catch(() => '');
      const err = new Error(`Gemini HTTP ${r.status}: ${body.slice(0, 300)}`);
      err.status = r.status;
      throw err;
    }

    if (stream) {
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const handleLine = rawLine => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') return;
        let packet;
        try {
          packet = JSON.parse(raw);
        } catch {
          return;
        }
        readPacket(packet, state);
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let split;
        while ((split = buffer.indexOf('\n')) >= 0) {
          handleLine(buffer.slice(0, split));
          buffer = buffer.slice(split + 1);
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) handleLine(buffer);
    } else {
      const packet = await r.json().catch(() => ({}));
      readPacket(packet, state);
    }
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('AI_TIMEOUT');
    throw e;
  } finally {
    clearTimeout(timer);
  }

  // SAFETY / RECITATION / MAX_TOKENS ইত্যাদিতে আউটপুট মাঝপথে কাটা যায়, তাই শুধু STOP গ্রহণযোগ্য।
  if (state.finish !== 'STOP') throw new Error(`AI_INCOMPLETE_${state.finish || 'UNKNOWN'}`);
  if (!state.text.trim()) throw new Error('AI_EMPTY_RESULT');

  return state.text;
}

// প্রতিটি মডেলের আউটপুট যাচাই করা হয়; ভুল হলে পরের মডেলে চেষ্টা হয়।
// সব মডেল ব্যর্থ হলে কোন মডেল কেন ব্যর্থ হল তার পুরো কারণ error-এ থাকে।
async function generateValidated(inputText, sourceBody, stream) {
  const system = getSystemInstruction('modify');
  const started = Date.now();
  const attempts = [];

  for (const model of MODIFY_JOB_MODELS) {
    const remaining = MODIFY_TOTAL_BUDGET - (Date.now() - started);
    if (remaining < 8000) {
      attempts.push(`${model}: skipped (time budget)`);
      break;
    }

    try {
      const raw = await callModel(model, system, inputText, stream, Math.min(MODIFY_JOB_TIMEOUT, remaining));
      const out = normalizeModelOutput(raw);
      validateFormat(out);
      validateChunkOutput(sourceBody, out);
      return out;
    } catch (e) {
      if (e.message === 'AI_NOT_CONFIGURED') throw e;
      const msg = String(e.message || e).replace(/\s+/g, ' ').slice(0, 140);
      attempts.push(`${model}: ${msg}`);
      console.warn(`[ai-jobs] model ${model} rejected: ${msg}`);
    }
  }

  throw new Error(`ALL_MODELS_FAILED | ${attempts.join(' ; ')}`);
}

async function runChunk(chunk, stream) {
  const body = String(chunk.text || '');
  const prefix = String(chunk.prefix || '');

  // শুধু শিরোনামের chunk-এ AI লাগে না
  if (!body.trim()) return prefix;

  const out = await generateValidated(buildChunkInput(body, chunk.previousContext, chunk.nextContext), body, stream);
  return prefix ? prefix + '\n\n' + out : out;
}

function sendSse(res, text) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.write(`data: ${JSON.stringify({ text })}\n\n`);
  res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
  res.end();
}

/* ---------- Job ---------- */

function jobRef(d, id) {
  return d.collection('aiJobs').doc(id);
}

async function getJob(d, id, device) {
  const ref = jobRef(d, id);
  const s = await ref.get();

  if (!s.exists || s.data().deviceId !== device || s.data().feature !== 'modify') return null;
  return { ref, data: s.data() };
}

export default async function handler(req, res) {
  if (!method(req, res, ['POST'])) return;

  const device = deviceId(req);
  if (!device) return json(res, 400, { error: 'Device ID সঠিক নয়।' });

  const { action } = req.body || {};
  const d = db();
  let featureForError = req.body?.feature;

  try {
    if (action === 'start') {
      const feature = req.body.feature;
      const text = String(req.body.text || '').trim();

      if (feature !== 'modify' || !text) {
        return json(res, 400, { error: 'গল্প ও সঠিক অপশন দিন।' });
      }

      const words = wordCount(text);

      if (words > MAX_WORDS) {
        return json(res, 413, {
          code: 'MAX_WORDS_EXCEEDED',
          error: 'এক ক্লিকে সর্বোচ্চ ২০,০০০ শব্দ দেওয়া যাবে।',
          wordCount: words
        });
      }

      const userRef = d.collection('users').doc(device);
      const snap = await userRef.get();
      const user = snap.exists ? snap.data() : {
        deviceId: device,
        modifyFree: MAX_WORDS,
        cutFree: MAX_WORDS,
        modifyPremium: 0,
        cutPremium: 0,
        everPremium: false
      };

      const code = balanceCode(user, feature, words);
      if (code) return usageError(res, code, feature);

      const chunks = splitStory(text, MODIFY_CHUNK_WORDS);
      if (!chunks.length) return json(res, 400, { error: 'গল্প ভাগ করা যায়নি।' });

      const id = crypto.randomUUID().replaceAll('-', '');
      const ref = jobRef(d, id);

      await ref.set({
        deviceId: device,
        feature,
        inputWords: words,
        sourceText: text,
        totalChunks: chunks.length,
        completedChunks: 0,
        failedChunks: 0,
        status: 'processing',
        charged: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      const batch = d.batch();

      chunks.forEach((chunk, i) => batch.set(ref.collection('chunks').doc(String(i).padStart(5, '0')), {
        index: i,
        prefix: chunk.prefix,
        text: chunk.body,
        previousContext: i > 0 ? chunks[i - 1].body.slice(-CONTEXT_CHARS) : '',
        nextContext: i < chunks.length - 1 ? chunks[i + 1].body.slice(0, CONTEXT_CHARS) : '',
        status: 'pending',
        attempts: 0
      }));

      await batch.commit();

      return json(res, 200, {
        jobId: id,
        totalChunks: chunks.length,
        inputWords: words,
        status: 'processing'
      });
    }

    const jobId = String(req.body.jobId || '');
    if (!/^[a-f0-9]{32}$/.test(jobId)) return json(res, 400, { error: 'Job ID সঠিক নয়।' });

    const found = await getJob(d, jobId, device);
    if (!found) return json(res, 404, { error: 'কাজটি পাওয়া যায়নি।' });

    const { ref, data } = found;
    featureForError = data.feature;

    if (action === 'status') {
      const snap = await ref.collection('chunks').orderBy('index').get();
      const rows = snap.docs.map(x => x.data());

      return json(res, 200, {
        jobId,
        status: data.status,
        totalChunks: data.totalChunks,
        completedChunks: rows.filter(x => x.status === 'completed').length,
        failedChunks: rows.filter(x => x.status === 'failed').length,
        charged: data.charged === true,
        result: data.result || null,
        inputWords: data.inputWords,
        outputWords: data.outputWords,
        chargedFrom: data.chargedFrom,
        ...(req.body.includeChunks === true ? {
          chunks: rows.map(x => ({
            index: x.index,
            status: x.status,
            attempts: x.attempts || 0,
            error: x.error || null,
            ...(req.body.includeResults === true && x.status === 'completed' ? { result: x.result || '' } : {})
          }))
        } : {})
      });
    }

    if (action === 'process-stream') {
      const index = Number(req.body.index);
      if (!Number.isInteger(index) || index < 0 || index >= data.totalChunks) {
        return json(res, 400, { error: 'Chunk নম্বর সঠিক নয়।' });
      }

      const cr = ref.collection('chunks').doc(String(index).padStart(5, '0'));
      const cs = await cr.get();

      if (!cs.exists) return json(res, 404, { error: 'Chunk পাওয়া যায়নি।' });
      if (cs.data().status === 'completed') return json(res, 409, { error: 'এই অংশ আগে থেকেই সম্পন্ন হয়েছে।' });

      await cr.set({
        status: 'processing',
        attempts: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      let result = '';

      try {
        result = await runChunk(cs.data(), true);
        await cr.set({ status: 'completed', result, updatedAt: FieldValue.serverTimestamp(), error: null }, { merge: true });
      } catch (e) {
        await cr.set({
          status: 'failed',
          error: String(e.message || 'AI_ERROR').slice(0, 700),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        console.error('[ai-jobs] modify stream failed', e);

        return json(res, 502, {
          code: 'CHUNK_FAILED',
          error: 'দুঃখিত, এই মুহূর্তে Modify সম্পন্ন করা যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
          index,
          detail: String(e.message || 'AI_ERROR').slice(0, 700)
        });
      }

      return sendSse(res, result);
    }

    if (action === 'process' || action === 'retry') {
      const index = Number(req.body.index);
      if (!Number.isInteger(index) || index < 0 || index >= data.totalChunks) {
        return json(res, 400, { error: 'Chunk নম্বর সঠিক নয়।' });
      }

      const cr = ref.collection('chunks').doc(String(index).padStart(5, '0'));
      const cs = await cr.get();

      if (!cs.exists) return json(res, 404, { error: 'Chunk পাওয়া যায়নি।' });
      if (cs.data().status === 'completed') return json(res, 200, { index, status: 'completed', alreadyDone: true });

      await cr.set({
        status: 'processing',
        attempts: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      try {
        const result = await runChunk(cs.data(), false);
        await cr.set({ status: 'completed', result, updatedAt: FieldValue.serverTimestamp(), error: null }, { merge: true });
      } catch (e) {
        await cr.set({
          status: 'failed',
          error: String(e.message || 'AI_ERROR').slice(0, 700),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        console.error('[ai-jobs] chunk failed', e);
        return json(res, 502, { code: 'CHUNK_FAILED', error: 'একটি অংশ সম্পন্ন হয়নি। Retry করে আবার চেষ্টা করুন।', index, detail: String(e.message || 'AI_ERROR').slice(0, 700) });
      }

      const fresh = await ref.collection('chunks').get();
      const done = fresh.docs.filter(x => x.data().status === 'completed').length;
      const failed = fresh.docs.filter(x => x.data().status === 'failed').length;

      await ref.set({ completedChunks: done, failedChunks: failed, updatedAt: FieldValue.serverTimestamp() }, { merge: true });

      return json(res, 200, { index, status: 'completed', completedChunks: done, totalChunks: data.totalChunks, failedChunks: failed });
    }

    if (action === 'finalize') {
      const chunksSnap = await ref.collection('chunks').orderBy('index').get();
      const chunks = chunksSnap.docs.map(x => x.data());

      if (chunks.length !== data.totalChunks || chunks.some(x => x.status !== 'completed')) {
        return json(res, 409, { code: 'CHUNKS_INCOMPLETE', error: 'সব অংশ সম্পন্ন হয়নি। ব্যর্থ অংশগুলো Retry করুন।' });
      }

      const rawResult = chunks.map(x => x.result).join('\n\n').trim();
      const result = mergeConsecutiveNarratorBlocks(rawResult);
      const sourceText = String(data.sourceText || '');
      const { missing, extra } = compareWholeStory(sourceText, result);

      if (missing > MAX_TOTAL_DRIFT || extra > MAX_TOTAL_DRIFT) {
        await ref.set({
          status: 'needs_review',
          missingRatio: Number(missing.toFixed(4)),
          extraRatio: Number(extra.toFixed(4)),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        return json(res, 422, {
          code: 'SOURCE_CONTENT_MISMATCH',
          error: 'Modify ফলাফলে মূল গল্পের সাথে অমিল পাওয়া গেছে (কিছু অংশ বাদ পড়েছে বা বাড়তি/ডুপ্লিকেট এসেছে)। কোনো ক্রেডিট কাটা হয়নি। আবার Modify চেষ্টা করুন।',
          missingRatio: Number(missing.toFixed(4)),
          extraRatio: Number(extra.toFixed(4))
        });
      }

      const userRef = d.collection('users').doc(device);
      let chargedFrom = 'free';

      await d.runTransaction(async tx => {
        const js = await tx.get(ref);
        const us = await tx.get(userRef);

        if (!js.exists) throw new Error('JOB_MISSING');
        if (js.data().charged === true) {
          chargedFrom = js.data().chargedFrom || 'free';
          return;
        }

        const u = us.exists ? us.data() : {
          deviceId: device,
          modifyFree: MAX_WORDS,
          cutFree: MAX_WORDS,
          modifyPremium: 0,
          cutPremium: 0,
          everPremium: false
        };

        const code = balanceCode(u, data.feature, data.inputWords);
        if (code) throw new Error(code);

        const patch = { updatedAt: FieldValue.serverTimestamp() };

        if (u.ownerAccess === true) {
          chargedFrom = 'owner';
        } else if (activePremium(u)) {
          const k = `${data.feature}Premium`;
          patch[k] = Math.max(0, Number(u[k]) || 0) - data.inputWords;
          chargedFrom = 'premium';
        } else {
          const k = `${data.feature}Free`;
          patch[k] = Math.min(MAX_WORDS, Math.max(0, Number(u[k] ?? MAX_WORDS) || 0)) - data.inputWords;
          chargedFrom = 'free';
        }

        if (us.exists) tx.update(userRef, patch);
        else tx.set(userRef, {
          deviceId: device,
          modifyFree: MAX_WORDS,
          cutFree: MAX_WORDS,
          modifyPremium: 0,
          cutPremium: 0,
          everPremium: false,
          subscriptionExpiresAt: null,
          createdAt: FieldValue.serverTimestamp(),
          ...patch
        });

        tx.update(ref, {
          charged: true,
          chargedFrom,
          status: 'completed',
          result,
          inputWords: data.inputWords,
          outputWords: wordCount(result),
          completedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      });

      const finalSnap = await ref.get();
      const finalData = finalSnap.data();

      return json(res, 200, {
        jobId,
        status: 'completed',
        result: finalData.result,
        inputWords: finalData.inputWords,
        outputWords: finalData.outputWords,
        chargedFrom: finalData.chargedFrom,
        charged: true
      });
    }

    return json(res, 400, { error: 'অজানা action।' });
  } catch (e) {
    if (['PREMIUM_BALANCE_TOO_LOW', 'PREMIUM_BALANCE_EMPTY', 'SUBSCRIPTION_EXPIRED', 'BALANCE_TOO_LOW', 'BALANCE_EMPTY'].includes(e.message)) {
      return usageError(res, e.message, featureForError);
    }

    console.error('[ai-jobs] server error', e);
    return json(res, 503, { code: 'SERVER_BUSY', error: 'সার্ভার সাময়িকভাবে ব্যস্ত। কিছুক্ষণ পরে আবার চেষ্টা করুন।' });
  }
}
