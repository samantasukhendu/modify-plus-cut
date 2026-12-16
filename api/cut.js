import crypto from 'node:crypto';
import { db, json, method, deviceId, activePremium, wordCount, FieldValue } from '../lib/server.js';

const MAX_WORDS = 15000;
const CHUNK_WORDS = 1000;
const MODIFY_CHUNK_WORDS = 1000;
const CUT_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const CUT_MODEL_TIMEOUT = 20000;
const CUT_THINKING_LEVELS = {
  'gemini-3.1-flash-lite': 'MINIMAL',
  'gemini-3.5-flash-lite': 'MINIMAL',
  'gemini-3.8-flash': 'MEDIUM'
};

function canTryNextModel(error) {
  return error?.message === 'AI_TIMEOUT' || [404, 503].includes(Number(error?.status));
}

function getSystemInstruction(feature) {

  return `তুমি Modify Plus Cut-এর বাংলা গল্পের সংলাপ আলাদা করার সহকারী। ব্যবহারকারীর দেওয়া গল্প থেকে সব চরিত্রের সংলাপ নির্ভুলভাবে আলাদা করে সাজাবে। নিচের নিয়মগুলো কঠোরভাবে মানবে:

১. প্রথমে গল্পের শুরু থেকে শেষ পর্যন্ত সব চরিত্র শনাক্ত করবে।
২. একজন চরিত্রের গল্পের যেখানেই সংলাপ থাকুক, সেই চরিত্রের সব সংলাপ এক জায়গায় ধারাবাহিকভাবে একত্র করবে। এরপর পরের চরিত্রের সব সংলাপ একইভাবে সাজাবে। কোনো সংলাপ বাদ যাবে না।
৩. প্রতিটি সংলাপের আগে সংশ্লিষ্ট চরিত্রের নাম লিখবে।
৪. কথকের বর্ণনা সংলাপের সঙ্গে মেশাবে না। সব বর্ণনামূলক অংশ “কথক:” নামে আলাদা বিভাগে রাখবে।
৫. মূল সংলাপ ও বর্ণনার শব্দ, বাক্য, অর্থ বা ভাষা পরিবর্তন করবে না। বানান সংশোধন, পুনর্লিখন, সংক্ষিপ্তকরণ বা নতুন সংলাপ যোগ করবে না।
৬. একই চরিত্রের সংলাপগুলো গল্পে যে ক্রমে এসেছে, সেই ক্রম বজায় রাখবে। চরিত্রগুলোর বিভাগ সাজানোর সময় প্রথম যে চরিত্রের সংলাপ এসেছে তাকে আগে রাখবে; এরপর প্রথম উপস্থিতির ক্রম অনুসরণ করবে।
৭. গল্পের শিরোনাম, লেখকের নাম এবং পর্ব/অধ্যায়ের নাম ও নম্বর অক্ষত রাখবে। এগুলোকে কোনো চরিত্রের সংলাপ হিসেবে ধরবে না।
৮. প্রতিটি সংলাপ/বর্ণনার অংশের পর একটি ফাঁকা লাইন দেবে, যাতে মানুষ সহজে ভয়েস-ওভার করতে পারেন।
৯. কোনো বক্তার পরিচয় নিশ্চিত না হলে নিজের থেকে চরিত্রের নাম বানাবে না; “অজ্ঞাত ব্যক্তি:” লিখবে।
১০. শুধু সাজানো সম্পূর্ণ ফলাফল দেবে। কোনো ভূমিকা, ব্যাখ্যা, মন্তব্য, সারাংশ বা অতিরিক্ত নির্দেশনা লিখবে না।`;
}

function splitStory(text, maxWords = CHUNK_WORDS) {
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
  const n = feature === 'modify' ? 'Modify' : 'Cut';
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

  if (feature === 'cut' && mode === 'chunk') {
    system += '\n\nগুরুত্বপূর্ণ: এটি সম্পূর্ণ গল্পের একটি অংশ। এই অংশে যত চরিত্র/কথক অংশ আছে সেগুলোই সাজাও। কোনো চরিত্র বা ঘটনা এই অংশে না থাকলে কল্পনা করবে না। পরে সব অংশ একত্রে বৈশ্বিকভাবে সাজানো হবে।';
  }

  if (feature === 'cut' && mode === 'aggregate') {
    system += '\n\nএটি বিভিন্ন অংশের মধ্যবর্তী ফলাফল। সব অংশ মিলিয়ে একই চরিত্রের সংলাপ এক জায়গায় একত্র করো। চরিত্রের প্রথম উপস্থিতির ক্রম এবং প্রতিটি চরিত্রের সংলাপের মূল ক্রম বজায় রাখো।';
  }

  let lastError;

  for (const model of CUT_MODELS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CUT_MODEL_TIMEOUT);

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
            thinkingConfig: { thinkingLevel: CUT_THINKING_LEVELS[model] }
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

// Cut: সব অংশের ফলাফল কোড দিয়ে একত্র করা (AI কল ছাড়া, তাই বড় গল্পেও টাইমআউট হয় না)
function normalizeCutLabel(raw) {
  return String(raw || '')
    .replace(/[*#_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCutLabel(line) {
  const m = line.match(/^\s*(?:#+\s*)?(?:\*\*)?([^:：\n]{1,40}?)(?:\*\*)?\s*[:：]\s*(.*)$/);
  if (!m) return null;

  const name = normalizeCutLabel(m[1]);
  if (!name) return null;
  if (/[।!?,.“”"‘’']/.test(name)) return null;
  if (name.split(' ').length > 4) return null;

  return { name, rest: m[2].trim() };
}

// একই চরিত্রের ভিন্ন লেখা মেলানো: "আয়েশা (ফোনে)" -> "আয়েশা", "ফারহান" -> "ফারহান খান"
// শুধু তখনই মেলায় যখন মূল নামটি সত্যিই আছে এবং মিলটি একটিমাত্র নামের সঙ্গে
function buildCutCanon(known) {
  const names = [...known];
  const map = new Map();
  const skip = new Set(['কথক', 'অজ্ঞাত ব্যক্তি']);

  for (const n of names) {
    let t = n;
    if (!skip.has(n)) {
      const base = n.replace(/\s*[(（][^)）]*[)）]\s*$/, '').trim();
      if (base && base !== n && known.has(base)) t = base;

      const words = t.split(' ');
      const longer = names.filter(o =>
        o !== t && !skip.has(o) && !/[(（]/.test(o) &&
        o.split(' ').length > words.length &&
        o.split(' ').slice(0, words.length).join(' ') === t
      );
      if (longer.length === 1) t = longer[0];
    }
    map.set(n, t);
  }

  return map;
}

function mergeCutResults(chunkResults) {
  const header = [];
  const groups = new Map();
  let current = null;

  const known = new Set();
  for (const result of chunkResults) {
    for (const raw of String(result || '').split('\n')) {
      const lb = parseCutLabel(raw.trim());
      if (lb) known.add(lb.name);
    }
  }
  const canon = buildCutCanon(known);

  for (const result of chunkResults) {
    const lines = String(result || '').split('\n');
    let entry = null;

    const flush = () => {
      if (!entry) return;
      const text = entry.lines.join(' ').trim();
      if (text) entry.group.push(text);
      entry = null;
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();

      if (!line) {
        flush();
        continue;
      }

      if (/^#/.test(line) && !parseCutLabel(line)) {
        flush();
        header.push(line);
        continue;
      }

      const label = parseCutLabel(line);

      if (label) {
        flush();
        label.name = canon.get(label.name) || label.name;
        if (!groups.has(label.name)) groups.set(label.name, []);
        current = label.name;
        entry = { group: groups.get(current), lines: label.rest ? [label.rest] : [] };
        continue;
      }

      if (entry) {
        entry.lines.push(line);
      } else if (current) {
        entry = { group: groups.get(current), lines: [line] };
      } else {
        header.push(line);
      }
    }

    flush();
  }

  const out = [];
  if (header.length) out.push(header.join('\n'));

  for (const [name, items] of groups) {
    for (const item of items) out.push(`${name}: ${item}`);
  }

  return out.join('\n\n').trim();
}

function jobRef(d, id) {
  return d.collection('aiJobs').doc(id);
}

async function getJob(d, id, device) {
  const ref = jobRef(d, id);
  const s = await ref.get();

  if (!s.exists || s.data().deviceId !== device) return null;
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

      if (!['modify', 'cut'].includes(feature) || !text) {
        return json(res, 400, { error: 'গল্প ও সঠিক অপশন দিন।' });
      }

      const words = wordCount(text);

      if (words > MAX_WORDS) {
        return json(res, 413, {
          code: 'MAX_WORDS_EXCEEDED',
          error: 'এক ক্লিকে সর্বোচ্চ ১৫,০০০ শব্দ দেওয়া যাবে।',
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

      const chunks = splitStory(text, feature === 'modify' ? MODIFY_CHUNK_WORDS : CHUNK_WORDS);
      if (!chunks.length) return json(res, 400, { error: 'গল্প ভাগ করা যায়নি।' });

      const id = crypto.randomUUID().replaceAll('-', '');
      const ref = jobRef(d, id);

      await ref.set({
        deviceId: device,
        feature,
        inputWords: words,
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
      if (data.feature !== 'modify') {
        return json(res, 400, { error: 'Streaming এই পরীক্ষায় শুধু Modify-এর জন্য চালু আছে।' });
      }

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
        const result = await gemini(cs.data().text, data.feature, 'chunk');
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

      let result;

        try {
          result = mergeCutResults(chunks.map(x => x.result));
        } catch (mergeError) {
          console.error('[ai-jobs] cut merge failed, using plain join', mergeError);
          result = '';
        }
        if (!result) result = chunks.map(x => x.result).join('\n\n').trim();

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