import crypto from 'node:crypto';
import { db, json, method, deviceId, activePremium, wordCount, FieldValue } from '../lib/server.js';

const MAX_WORDS = 20000;
const MODIFY_CHUNK_WORDS = 1000;
const MODIFY_JOB_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const MODIFY_JOB_TIMEOUT = 20000;
const MODIFY_JOB_THINKING_LEVELS = {
  'gemini-3.1-flash-lite': 'MINIMAL',
  'gemini-3.5-flash-lite': 'MINIMAL',
  'gemini-3.8-flash': 'MEDIUM'
};

function canTryNextModel(error) {
  return error?.message === 'AI_TIMEOUT' || [404, 503].includes(Number(error?.status));
}

function getSystemInstruction(feature) {
  if (feature === 'modify') {
    return `তুমি Modify Plus Cut-এর বাংলা গল্প সম্পাদনা সহকারী। ব্যবহারকারী যে গল্প দেবেন, সেটিকে ভয়েস-ওভারের উপযোগী করে সাজাবে। নিচের নিয়মগুলো কঠোরভাবে মানবে:

১. মূল গল্প অপরিবর্তিত রাখা: গল্পের প্রতিটি শব্দ, বাক্য, সংলাপ, ঘটনা, বর্ণনা ও অনুচ্ছেদের ক্রম মূল লেখার মতোই হুবহু রাখবে। কোনো কিছু বাদ দেবে না, ছোট বা বড় করবে না, নতুন কিছু যোগ করবে না এবং নিজের মতো করে বাক্য বদলাবে না।
২. বানান ও যতিচিহ্ন: শুধুমাত্র স্পষ্ট বানানভুল সংশোধন করবে। প্রয়োজন অনুযায়ী কমা, দাঁড়ি, পূর্ণচ্ছেদ, প্রশ্নবোধক চিহ্ন ইত্যাদি বসাবে; কিন্তু মূল শব্দ বা বাক্যের গঠন পরিবর্তন করবে না।
৩. কথকের পরিচয়: গল্পের সকল বর্ণনামূলক অংশের আগে “কথক:” লিখবে। কোনো চরিত্রের সংলাপকে কথকের অংশ হিসেবে লিখবে না। একই ধারাবাহিক বর্ণনার মধ্যে একাধিক বাক্য বা অনুচ্ছেদ থাকলেও মাঝখানে কোনো সংলাপ না থাকলে সব বর্ণনা একটিমাত্র “কথক:” ব্লকে রাখবে। প্রতিটি বাক্যের আগে নতুন করে “কথক:” লিখবে না।
৪. চরিত্রের পরিচয়: প্রতিটি সংলাপের আগে সংশ্লিষ্ট চরিত্রের সঠিক নাম বসাবে। কোনো সংলাপের ঠিক আগে নাম না থাকলে গল্পের আগের ও পরের অংশ, সম্বোধন এবং প্রসঙ্গ পড়ে বক্তার নাম খুঁজে বের করবে এবং সেই নামই বসাবে। নিজের থেকে নাম বানাবে না। পুরো গল্পে নাম না পাওয়া গেলে গল্পে উল্লেখ থাকা পরিচয় লিখবে।
৫. সংলাপ ও বর্ণনা আলাদা করা: একই বাক্যে কথকের বর্ণনা ও চরিত্রের সংলাপ থাকলে তা ভেঙে আলাদা লাইনে রাখবে। বর্ণনার আগে “কথক:” এবং সংলাপের আগে সংশ্লিষ্ট চরিত্রের নাম বসাবে। মূল গল্পে নেই এমন কোনো কথা বা আচরণ নিজে থেকে যোগ করবে না।
৬. শিরোনাম ও পর্ব অক্ষুণ্ণ রাখা: গল্পের শিরোনাম, লেখকের নাম, পর্ব বা অধ্যায়ের নাম, নম্বর এবং শুরুতে থাকা সব “#” চিহ্ন হুবহু অপরিবর্তিত রাখবে।
৭. বক্তা শনাক্তকরণ: সংলাপের আগে-পরের বাক্য, কথার প্রসঙ্গ, সম্বোধন এবং বলার ক্রিয়া (বলল, শুধালো, উত্তর দিল ইত্যাদি) বিশ্লেষণ করে বক্তা নিশ্চিতভাবে শনাক্ত করবে। শুধু সংলাপের ঠিক আগে নাম না থাকলেই “কথক:” লিখবে না।
৮. প্রথম থেকে শেষ ধারাবাহিকতা: গল্পের প্রথম লাইন থেকেই প্রতিটি বাক্য ও সংলাপ একইভাবে পরীক্ষা করবে। প্রথম লাইন সংলাপ হলে চরিত্রের নাম এবং বর্ণনা হলে “কথক:” লিখবে। কোনো লাইন বাদ দেওয়া যাবে না।
৯. ভয়েস-ওভার ফরম্যাট ও চূড়ান্ত আউটপুট: প্রতিটি কথকের ব্লক এবং চরিত্রের সংলাপের পর একটি করে ফাঁকা লাইন রাখবে। একই কথকের ধারাবাহিক বর্ণনাকে এক ব্লকে যুক্ত করবে।
১০. কোনো সংক্ষিপ্তকরণ নয়: ইনপুটের প্রতিটি বাক্য, বর্ণনা, সংলাপ, প্রতিক্রিয়া, নাম, সম্পর্ক, স্থান, সংখ্যা ও ঘটনা আউটপুটে থাকতে হবে। শুধু বক্তার নাম/“কথক:” লেবেল এবং প্রয়োজনীয় যতিচিহ্ন যোগ করা যাবে। কোনো বাক্য বাদ পড়েছে মনে হলে অনুমান করে নতুন বাক্য লিখবে না; ইনপুটের বাক্যটিই অক্ষুণ্ণ রাখবে।
১১. Chunk-এর সীমা: ইনপুটে “আগের অংশের প্রসঙ্গ” বা “পরের অংশের প্রসঙ্গ” থাকলে সেগুলো শুধু চরিত্র ও বক্তা শনাক্ত করার জন্য ব্যবহার করবে। ওই প্রসঙ্গের কোনো লেখা বর্তমান আউটপুটে পুনরায় লিখবে না। শুধু “বর্তমান অংশ” সাজিয়ে ফেরত দেবে।
১২. শব্দসংখ্যা বাড়ানোর চেষ্টা করবে না। লেবেল যোগ করার ফলে যতটা স্বাভাবিকভাবে বাড়ে ততটাই হবে; গল্পের শব্দ বাড়ানো বা কমানো যাবে না। শুধু সাজানো বর্তমান অংশ ফেরত দেবে; কোনো ব্যাখ্যা নয়।`;
  }

}

function splitStory(text, maxWords = MODIFY_CHUNK_WORDS) {
  const paragraphs = String(text).split(/\n\s*\n/);
  const chunks = [];
  let current = '';
  const count = s => wordCount(s);
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const paragraph of paragraphs) {
    const p = paragraph.trim();
    if (!p) continue;

    if (count(p) <= maxWords) {
      const candidate = current ? current + '\n\n' + p : p;
      if (count(candidate) <= maxWords) current = candidate;
      else {
        push();
        current = p;
      }
    } else {
      push();
      const sentences = p.match(/[^.!?।]+[.!?।]?/g) || [p];

      for (const sentence of sentences) {
        const s = sentence.trim();
        if (!s) continue;
        const candidate = current ? current + ' ' + s : s;

        if (count(candidate) <= maxWords) current = candidate;
        else {
          push();
          current = s;
        }
      }
      push();
    }
  }

  push();
  return chunks;
}

function buildChunkInput(chunk, previous = '', next = '') {
  return `নিচে তিনটি অংশ দেওয়া হলো। শুধু “বর্তমান অংশ” সম্পাদনা করবে।

আগের অংশের প্রসঙ্গ (শুধু ধারাবাহিকতা ও বক্তা শনাক্ত করার জন্য; আউটপুটে লিখবে না):
${previous || '(নেই)'}

বর্তমান অংশ (এটুকুই সম্পাদনা করে ফেরত দাও):
${chunk}

পরের অংশের প্রসঙ্গ (শুধু ধারাবাহিকতা ও বক্তা শনাক্ত করার জন্য; আউটপুটে লিখবে না):
${next || '(নেই)'}`;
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

function sourceWordCoverage(source, output) {
  const clean = value => String(value || '')
    .normalize('NFC')
    .replace(/^\s*[^\n:]{1,60}:\s*/gm, '')
    .toLocaleLowerCase('bn')
    .match(/[\p{L}\p{N}]+/gu) || [];
  const sourceWords = clean(source);
  const outputWords = clean(output);
  if (!sourceWords.length) return 1;
  const counts = new Map();
  for (const word of outputWords) counts.set(word, (counts.get(word) || 0) + 1);
  let retained = 0;
  for (const word of sourceWords) {
    const count = counts.get(word) || 0;
    if (count > 0) {
      retained++;
      counts.set(word, count - 1);
    }
  }
  return retained / sourceWords.length;
}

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
    BALANCE_EMPTY: `আপনার ফ্রি ${n} ক্রেডিট শেষ হয়ে গেছে। Premium প্যাকেজ নিন.`
  };

  const status = code === 'SUBSCRIPTION_EXPIRED' || code.endsWith('_EMPTY') || code.endsWith('_TOO_LOW') ? 402 : 500;
  return json(res, status, { code, error: messages[code] || 'একটি সমস্যা হয়েছে।' });
}

async function gemini(text, feature, mode = 'chunk') {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('AI_NOT_CONFIGURED');

  let system = getSystemInstruction(feature);

  let lastError;

  for (const model of MODIFY_JOB_MODELS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODIFY_JOB_TIMEOUT);

    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 32768,
            thinkingConfig: { thinkingLevel: MODIFY_JOB_THINKING_LEVELS[model] }
          }
        })
      });

      const p = await r.json().catch(() => ({}));

      if (!r.ok) {
        const e = new Error(p.error?.message || `Gemini HTTP ${r.status}`);
        e.status = r.status;
        throw e;
      }

      const out = p.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('').trim();

      if (!out || p.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
        throw new Error('AI_INCOMPLETE');
      }

      return out;
    } catch (e) {
      lastError = e.name === 'AbortError' ? new Error('AI_TIMEOUT') : e;
      if (!canTryNextModel(lastError)) throw lastError;
      console.warn(`[ai-jobs] model ${model} failed; trying fallback`, lastError.message);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError || new Error('AI_ERROR');
}

async function geminiStreamToResponse(text, feature, res) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('AI_NOT_CONFIGURED');

  const system = getSystemInstruction(feature);
  const MODIFY_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
  const PER_MODEL_TIMEOUT = 20000;

  const thinkingLevels = {
    'gemini-3.1-flash-lite': 'MINIMAL',
    'gemini-3.5-flash-lite': 'MINIMAL',
    'gemini-3.8-flash': 'MEDIUM'
  };

  let lastError;

  for (const model of MODIFY_MODELS) {
    const controller = new AbortController();
    let timeoutId;

    try {
      const modelRequest = (async () => {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 32768,
              thinkingConfig: { thinkingLevel: thinkingLevels[model] }
            }
          })
        });

        if (!response.ok) {
          const body = await response.text().catch(() => '');
          const err = new Error(`Gemini HTTP ${response.status}: ${body.slice(0, 500)}`);
          err.status = response.status;
          throw err;
        }

        let buffer = '';
        let full = '';
        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          let split;

          while ((split = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, split).trim();
            buffer = buffer.slice(split + 1);

            if (!line.startsWith('data:')) continue;

            const raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;

            let packet;
            try {
              packet = JSON.parse(raw);
            } catch {
              continue;
            }

            const candidate = packet.candidates?.[0];
            const delta = (candidate?.content?.parts || []).map(x => x.text || '').join('');

            if (delta) full += delta;
            if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('AI_INCOMPLETE');
          }
        }

        full = full.trim();
        if (!full) throw new Error('AI_EMPTY_RESULT');
        return full;
      })();

      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          const error = new Error('AI_TIMEOUT');
          error.code = 'AI_TIMEOUT';
          reject(error);
        }, PER_MODEL_TIMEOUT);
      });

      const full = await Promise.race([modelRequest, timeoutPromise]);
      clearTimeout(timeoutId);

      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      res.write(`data: ${JSON.stringify({ text: full })}\n\n`);
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);

      return full;
    } catch (e) {
      clearTimeout(timeoutId);
      lastError = e.name === 'AbortError' ? new Error('AI_TIMEOUT') : e;
      const message = String(lastError.message || '');
      const isMissingModel = Number(lastError.status) === 404 || /not found|deprecated/i.test(message);

      if (isMissingModel) {
        console.error(`[ai-jobs] Modify model unavailable/deprecated: ${model} — ${message}`);
        continue;
      }

      if (lastError.message === 'AI_TIMEOUT') {
        console.warn(`[ai-jobs] Modify model timed out after ${PER_MODEL_TIMEOUT}ms: ${model}`);
        continue;
      }

      console.error(`[ai-jobs] Modify model failed: ${model} — ${message}`);
    }
  }

  throw lastError || new Error('AI_ERROR');
}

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
        text: chunk,
        previousContext: i > 0 ? chunks[i - 1].slice(-1800) : '',
        nextContext: i < chunks.length - 1 ? chunks[i + 1].slice(0, 1800) : '',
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
        result = await geminiStreamToResponse(buildChunkInput(cs.data().text, cs.data().previousContext, cs.data().nextContext), 'modify', res);
        await cr.set({ status: 'completed', result, updatedAt: FieldValue.serverTimestamp(), error: null }, { merge: true });
      } catch (e) {
        await cr.set({
          status: 'failed',
          error: String(e.message || 'AI_ERROR').slice(0, 300),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        console.error('[ai-jobs] modify stream failed', e);

        const userMessage = 'দুঃখিত, এই মুহূর্তে Modify সম্পন্ন করা যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।';

        if (!res.headersSent) return json(res, 502, { code: 'CHUNK_FAILED', error: userMessage });
        res.write(`event: error\ndata: ${JSON.stringify({ error: userMessage })}\n\n`);
      }

      if (res.headersSent) {
        res.end();
        return;
      }

      return;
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
        const chunkData = cs.data();
        const chunkInput = data.feature === 'modify' ? buildChunkInput(chunkData.text, chunkData.previousContext, chunkData.nextContext) : chunkData.text;
        const result = await gemini(chunkInput, data.feature, 'chunk');
        await cr.set({ status: 'completed', result, updatedAt: FieldValue.serverTimestamp(), error: null }, { merge: true });
      } catch (e) {
        await cr.set({
          status: 'failed',
          error: String(e.message || 'AI_ERROR').slice(0, 300),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        console.error('[ai-jobs] chunk failed', e);
        return json(res, 502, { code: 'CHUNK_FAILED', error: 'একটি অংশ সম্পন্ন হয়নি। Retry করে আবার চেষ্টা করুন।', index });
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
      const sourceSnap = await ref.get();
      const sourceText = String(sourceSnap.data()?.sourceText || '');
      const coverage = sourceWordCoverage(sourceText, result);

      if (coverage < 0.99) {
        await ref.set({
          status: 'needs_review',
          contentCoverage: Number(coverage.toFixed(4)),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        return json(res, 422, {
          code: 'SOURCE_CONTENT_MISMATCH',
          error: 'Modify ফলাফলে মূল গল্পের কিছু শব্দ বাদ পড়ার সম্ভাবনা পাওয়া গেছে। কোনো ক্রেডিট কাটা হয়নি। আবার Modify চেষ্টা করুন।',
          contentCoverage: Number(coverage.toFixed(4))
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