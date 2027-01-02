import crypto from 'node:crypto';
import { db, json, deviceId, activePremium, FieldValue } from '../lib/server.js';

// GET: ফোনে চলার অফলাইন কাট কোড দেয়। POST: শুধু ক্রেডিট check/charge/release; গল্প এখানে আসে না।
const CLIENT_SCRIPT = "/* Modify Plus — অফলাইন কাট ইঞ্জিন (ইন্টারনেট/AI লাগে না) */\n(function (root) {\n  'use strict';\n\n  const NARRATOR = 'কথক';\n  const UNKNOWN = 'অজ্ঞাত ব্যক্তি';\n\n  // য়, ড়, ঢ় দুইভাবে টাইপ হয়; তুলনার আগে এক করা হয় (মূল লেখা বদলায় না)\n  const norm = s => String(s).normalize('NFC');\n\n  const SPEECH = norm('(?:বলল|বললো|বল্ল|বল্লো|বললেন|বললাম|বলে|বলেন|বলছে|বলছেন|বলছিল|বলছিলো|বলতে|বলিল|কহিল|জিজ্ঞেস|জিজ্ঞাসা|জিগ্যেস|উত্তর|জবাব|চিৎকার|ডাকল|ডাকলো)');\n  const SPEECH_RE = new RegExp('(^|\\\\s)' + SPEECH + '(?=$|[\\\\s,।:!?—-])');\n  const RELATIONS = ['মা', 'বাবা', 'আম্মু', 'আব্বু', 'আম্মা', 'আব্বা', 'ভাইয়া', 'আপু', 'ভাবি', 'দাদু', 'দাদি', 'নানু', 'চাচা', 'চাচি', 'মামা', 'মামি', 'খালা', 'ফুফু'].map(norm);\n  const NOT_NAMES = ['বিঃদ্রঃ', 'বি দ্র', 'দ্রষ্টব্য', 'নোট', 'সময়', 'তারিখ', 'স্থান', 'ঠিকানা', 'বিষয়'].map(norm);\n  const META_RE = new RegExp(norm('^(#|(গল্প(ের)?( নাম)?|লেখক|লেখিকা|লেখা|কলমে|পর্ব|অধ্যায়)(?=$|[\\\\s:：ঃ_#।\\\\-–—০-৯0-9]))'));\n\n  function cleanName(raw) {\n    return norm(raw).replace(/[*_`~]/g, '').replace(/\\s+/g, ' ').trim();\n  }\n\n  function validName(name) {\n    return !!name && name.length <= 30 && name.split(' ').length <= 4 &&\n      !/[।!?,.;“”\"‘’'#]/.test(name) && /\\p{L}/u.test(name) && !NOT_NAMES.includes(name);\n  }\n\n  // \"নাম: সংলাপ\" / \"নামঃ সংলাপ\"\n  function colonLabel(line) {\n    const m = line.match(/^([^:：ঃ\\n]{1,40}?)\\s*(?:[:：]|ঃ(?=\\s))\\s*(.*)$/);\n    if (!m) return null;\n    const name = cleanName(m[1]);\n    return validName(name) ? { name, text: m[2].trim() } : null;\n  }\n\n  // \"নাম- সংলাপ\" (শুধু পরিচিত বা বারবার আসা নামের জন্য)\n  function dashLabel(line) {\n    const m = line.match(/^([^-–—\\n]{1,30}?)\\s*(?:[–—]|-(?=\\s))\\s*(.+)$/);\n    if (!m) return null;\n    const name = cleanName(m[1]);\n    return validName(name) ? { name, text: m[2].trim() } : null;\n  }\n\n  // বর্ণনা থেকে বক্তা: নিশ্চিত না হলে null (আন্দাজ করা হয় না)\n  function speakerFrom(narration, names) {\n    const n = norm(narration);\n    if (!SPEECH_RE.test(n)) return null;\n    const padded = ' ' + n.replace(/[,।!?:;—–\\-\"“”()]/g, ' ').replace(/\\s+/g, ' ') + ' ';\n    // \"শিহাবকে\", \"রিয়ার\" ধরা হবে না; শুধু হুবহু নাম বা নাম+ও\n    const hits = [...names].filter(x => padded.includes(' ' + x + ' ') || padded.includes(' ' + x + 'ও '));\n    const longest = hits.filter(h => !hits.some(o => o !== h && o.includes(h)));\n    return longest.length === 1 ? longest[0] : null;\n  }\n\n  function joinOpenQuotes(lines) {\n    const out = [];\n    const open = s => (s.match(/\"/g) || []).length % 2 === 1 ||\n      (s.match(/“/g) || []).length > (s.match(/”/g) || []).length;\n    for (let i = 0; i < lines.length; i++) {\n      let line = lines[i];\n      if (open(line)) {\n        let joined = line, j = i;\n        while (open(joined) && j + 1 < lines.length && j - i < 6) joined += ' ' + lines[++j];\n        if (!open(joined)) { line = joined; i = j; }\n      }\n      out.push(line);\n    }\n    return out;\n  }\n\n  function cutStory(input, extraNames) {\n    const lines = joinOpenQuotes(String(input || '').replace(/\\r/g, '').split('\\n')\n      .map(l => l.replace(/[\\u200B\\uFEFF]/g, '').trim()).filter(Boolean));\n\n    // ধাপ ১: আগে সব নাম খুঁজে নেওয়া\n    const names = new Set((extraNames || []).map(cleanName).filter(Boolean));\n    const dashCount = new Map();\n    for (const line of lines) {\n      if (META_RE.test(norm(line))) continue;\n      const c = colonLabel(line);\n      if (c && c.name !== NARRATOR && c.name !== UNKNOWN && !SPEECH_RE.test(c.name)) names.add(c.name);\n      const d = !c && dashLabel(line);\n      if (d) dashCount.set(d.name, (dashCount.get(d.name) || 0) + 1);\n    }\n    for (const [name, count] of dashCount) if (count >= 2 && !SPEECH_RE.test(name)) names.add(name);\n    const candidates = new Set([...names, ...RELATIONS]);\n\n    const header = [], episodes = [], parts = [];\n    const add = (speaker, text) => { if (text.trim()) parts.push({ speaker, text: text.trim() }); };\n    let pending = null; // আগের লাইনে \"রিয়া বলল,\" থাকলে পরের সংলাপ রিয়ার\n\n    lines.forEach((line, i) => {\n      // শিরোনাম, লেখক, পর্ব\n      if (META_RE.test(norm(line)) && line.length <= 80) {\n        header.push(line);\n        if (/পর্ব|অধ্যা/.test(norm(line))) episodes.push(line);\n        return;\n      }\n      const next = lines[i + 1] || '';\n      if (!parts.length && line.length <= 50 && !/[।!?:：\"“”ঃ]/.test(line) && !/^[-–—]/.test(line) &&\n          (META_RE.test(norm(next)) || header.length === 0 && i === 0 && lines.length > 2)) {\n        header.push(line);\n        return;\n      }\n\n      // নাম দেওয়া সংলাপ\n      let label = colonLabel(line);\n      if (label && SPEECH_RE.test(label.name)) {           // \"রিয়া বলল: ...\"\n        const who = speakerFrom(label.name, candidates);\n        add(NARRATOR, line.slice(0, line.length - label.text.length));\n        if (label.text) add(who || UNKNOWN, label.text); else pending = who;\n        return;\n      }\n      if (!label) {\n        const d = dashLabel(line);\n        if (d && (names.has(d.name) || d.name === NARRATOR)) label = d;\n      }\n      if (label) {\n        pending = null;\n        if (label.text) add(label.name, label.text); else pending = label.name;\n        return;\n      }\n\n      // \"- সংলাপ\"\n      const dash = line.match(/^[-–—]+\\s*(.+)$/);\n      if (dash && !/[\"“”]/.test(line)) {\n        add(pending || UNKNOWN, dash[1]);\n        pending = null;\n        return;\n      }\n\n      // উদ্ধৃতি চিহ্নের ভেতরের সংলাপ\n      const pieces = line.split(/(“[^”]*”|\"[^\"]*\")/).filter(p => p.trim());\n      const speaking = SPEECH_RE.test(norm(line));\n      const segs = [];\n      for (const p of pieces) {\n        const q = /^(“[^”]*”|\"[^\"]*\")$/.test(p);\n        const inner = q ? p.slice(1, -1).trim() : '';\n        const isTalk = q && inner && (speaking || pending || /[।!?…]$/.test(inner) || pieces.length === 1);\n        const last = segs[segs.length - 1];\n        if (isTalk) segs.push({ talk: true, text: inner });\n        else if (last && !last.talk) last.text += p;\n        else if (last && !/[\\p{L}\\p{N}]/u.test(p)) last.text += p.trim();   // বাড়তি \"।\" বা \",\"\n        else segs.push({ talk: false, text: p });\n      }\n      if (!segs.some(s => s.talk)) {\n        add(NARRATOR, line);\n        pending = SPEECH_RE.test(norm(line)) && /[,:—–-]$/.test(line) ? speakerFrom(line, candidates) : null;\n        return;\n      }\n      const narration = segs.filter(s => !s.talk).map(s => s.text).join(' ');\n      const who = speakerFrom(narration, candidates) || pending || UNKNOWN;\n      for (const s of segs) add(s.talk ? who : NARRATOR, s.text);\n      pending = null;\n    });\n\n    return { header, episodes, parts };\n  }\n\n  function speakersOf(result) {\n    return [...new Set(result.parts.map(p => p.speaker))];\n  }\n\n  function speakerText(result, name) {\n    return [name, ...result.episodes,\n      ...result.parts.filter(p => p.speaker === name).map(p => name + ': ' + p.text)].join('\\n\\n');\n  }\n\n  function fullText(result) {\n    const out = result.header.length ? [result.header.join('\\n')] : [];\n    for (const name of speakersOf(result)) {\n      for (const p of result.parts) if (p.speaker === name) out.push(name + ': ' + p.text);\n    }\n    return out.join('\\n\\n');\n  }\n\n  const api = { cutStory, speakersOf, speakerText, fullText, NARRATOR, UNKNOWN };\n  if (typeof module !== 'undefined' && module.exports) module.exports = api;\n  else root.OfflineCut = api;\n})(typeof window !== 'undefined' ? window : this);\n(function () {\n  'use strict';\n  const el = (tag, text, cls) => {\n    const e = document.createElement(tag);\n    if (text) e.textContent = text;\n    if (cls) e.className = cls;\n    return e;\n  };\n  const byId = id => document.getElementById(id);\n  const store = {\n    get(k) { try { return JSON.parse(localStorage.getItem('mpc_keep_' + k)); } catch (e) { return null; } },\n    set(k, v) { try { localStorage.setItem('mpc_keep_' + k, JSON.stringify(v)); } catch (e) { console.warn('save failed', e); } },\n    del(k) { try { localStorage.removeItem('mpc_keep_' + k); } catch (e) {} }\n  };\n  let cut = store.get('cutResult');\n\n  document.head.append(el('style', '#cutSpeakers .speaker>button{display:block;width:100%}#cutSpeakers .part{white-space:pre-wrap;margin:8px 0 0}#cutSpeakers .who{width:auto;max-width:100%;font-size:13px;padding:4px;margin:4px 0 16px}'));\n  const list = el('div');\n  list.id = 'cutSpeakers';\n  byId('cutResult').after(list);\n\n  async function copyPart(text) {\n    try { await window.copyValue(text); window.showCopyToast(); } catch (e) { window.showCopyToast('Copy failed'); }\n  }\n\n  function renderCut() {\n    list.textContent = '';\n    if (!cut) return;\n    byId('cutResultBox').classList.remove('hidden');\n    byId('cutResult').textContent = OfflineCut.fullText(cut);\n    byId('cutCount').textContent = cut.count || '';\n    const speakers = OfflineCut.speakersOf(cut);\n    const choices = [...new Set([...speakers, OfflineCut.NARRATOR, OfflineCut.UNKNOWN])];\n    list.append(el('p', 'কোনো অংশ ভুল বক্তার নিচে গেলে নিচের নাম থেকে বদলে দিন।', 'muted'));\n    speakers.forEach(name => {\n      const card = el('div', '', 'item speaker');\n      card.append(el('h3', name));\n      cut.episodes.forEach(x => card.append(el('p', x)));\n      cut.parts.filter(p => p.speaker === name).forEach(p => {\n        card.append(el('p', name + ': ' + p.text, 'part'));\n        const s = el('select', '', 'field who');\n        choices.concat('+ নতুন নাম').forEach(c => s.add(new Option(c, c)));\n        s.value = name;\n        s.onchange = () => {\n          let v = s.value;\n          if (v === '+ নতুন নাম') v = (prompt('বক্তার নাম লিখুন') || '').trim();\n          if (v) { p.speaker = v; store.set('cutResult', cut); }\n          const y = window.scrollY; renderCut(); window.scrollTo(0, y);\n        };\n        card.append(s);\n      });\n      const b = el('button', name + ' — সব অংশ কপি', 'green');\n      b.type = 'button';\n      b.onclick = () => copyPart(OfflineCut.speakerText(cut, name));\n      card.append(b);\n      list.append(card);\n    });\n  }\n\n  // সার্ভারে শুধু শব্দ সংখ্যা যায়, গল্প যায় না\n  async function billing(action, payload) {\n    const response = await fetch('/api/cut', {\n      method: 'POST', credentials: 'same-origin',\n      headers: { 'Content-Type': 'application/json', 'X-Device-ID': window.getDeviceId() },\n      body: JSON.stringify({ action, ...payload })\n    });\n    let data = {};\n    try { data = await response.json(); } catch (e) {}\n    if (!response.ok) {\n      const error = new Error(data.error || 'ক্রেডিট যাচাই করা যায়নি।');\n      error.status = response.status;\n      throw error;\n    }\n    return data;\n  }\n\n  function show(text, words) {\n    cut = OfflineCut.cutStory(text);\n    cut.count = `Input: ${words.toLocaleString()} words`;\n    store.set('cutResult', cut);\n    renderCut();\n  }\n\n  async function runOfflineCut() {\n    const btn = byId('cutRunBtn');\n    const text = byId('cutInput').value.trim();\n    let pending = store.get('pending');\n    if (!pending && !text) return alert('আগে গল্প পেস্ট করুন।');\n    if (cut) return alert('আগের রেজাল্ট আছে। আগে \"Clear Result\" চাপুন।');\n    const words = window.countWordsLive(text);\n    if (!pending && words > 15000) return alert('এক ক্লিকে সর্বোচ্চ ১৫,০০০ শব্দ দেওয়া যাবে।');\n\n    btn.disabled = true;\n    btn.textContent = 'Checking credits…';\n    let token = null;\n    try {\n      // আগের বার ক্রেডিট নিশ্চিত না হলে আগে সেটা শেষ করা হয় (দুইবার কাটে না)\n      if (pending) {\n        try {\n          await billing('charge', { token: pending.token, words: pending.words });\n          store.del('pending');\n          show(pending.text, pending.words);\n          await window.refreshUsage();\n          return;\n        } catch (e) {\n          if (!e.status || e.status >= 500) throw e;\n          store.del('pending');\n          if (!text) throw e;\n        }\n      }\n      token = (await billing('check', { words })).token;\n      // চার্জের আগে মনে রাখা হয়, যাতে অ্যাপ বন্ধ হলেও ক্রেডিট দিয়ে রেজাল্ট হারায় না\n      store.set('pending', { token, words, text });\n      await billing('charge', { token, words });\n      store.del('pending');\n      show(text, words);\n      await window.refreshUsage();\n    } catch (e) {\n      const unknown = !e.status || e.status >= 500;\n      if (!unknown) {\n        store.del('pending');\n        if (token) { try { await billing('release', { token }); } catch (_) {} }\n      }\n      if (e.status === 402) window.openPage('premium');\n      alert(unknown ? 'সার্ভারের সাথে সংযোগ হয়নি। ইন্টারনেট চালু রেখে আবার Cut Now চাপুন।' : e.message);\n    } finally {\n      btn.disabled = false;\n      btn.textContent = 'Cut Now';\n    }\n  }\n\n  const oldRunAI = window.runAI;\n  window.runAI = feature => feature === 'cut' ? runOfflineCut() : oldRunAI(feature);\n\n  // গল্প ও রেজাল্ট: Clear না চাপা পর্যন্ত থাকবে\n  const oldClearInput = window.clearInput;\n  window.clearInput = (id, feature) => { oldClearInput(id, feature); store.del(id); };\n  const oldClearResult = window.clearResult;\n  window.clearResult = feature => {\n    oldClearResult(feature);\n    if (feature === 'cut') { cut = null; list.textContent = ''; }\n    store.del(feature + 'Result');\n  };\n  ['modify', 'cut'].forEach(f => {\n    const input = byId(f + 'Input');\n    if (!input.value) input.value = store.get(f + 'Input') || '';\n    window.updateWordCount(f);\n    input.addEventListener('input', () => store.set(f + 'Input', input.value));\n  });\n\n  // Modify রেজাল্ট: ক্রেডিটের কাজ শেষ হলে সেভ হয়; ব্যর্থ হলে থাকে না\n  const out = byId('modifyResult');\n  const saved = store.get('modifyResult');\n  if (saved) {\n    out.textContent = saved.text;\n    byId('modifyCount').textContent = saved.count;\n    byId('modifyResultBox').classList.remove('hidden');\n  }\n  const runBtn = byId('modifyRunBtn');\n  const keep = () => {\n    if (runBtn.disabled) return;\n    if (out.textContent) store.set('modifyResult', { text: out.textContent, count: byId('modifyCount').textContent });\n    else store.del('modifyResult');\n  };\n  const watch = new MutationObserver(keep);\n  [out, byId('modifyCount')].forEach(n => watch.observe(n, { childList: true, characterData: true, subtree: true }));\n  watch.observe(runBtn, { attributes: true, attributeFilter: ['disabled'] });\n\n  renderCut();\n})();\n";

const MAX_WORDS = 20000; // মোট ফ্রি ক্রেডিট
const MAX_PER_CLICK = 15000;
const LOCK_MS = 2 * 60 * 1000;

function balanceCode(user, words) {
  if (user.ownerAccess === true) return null;
  if (activePremium(user)) {
    const balance = Math.max(0, Number(user.cutPremium) || 0);
    return balance >= words ? null : (balance ? 'PREMIUM_BALANCE_TOO_LOW' : 'PREMIUM_BALANCE_EMPTY');
  }
  if (user.everPremium) return 'SUBSCRIPTION_EXPIRED';
  const balance = Math.min(MAX_WORDS, Math.max(0, Number(user.cutFree ?? MAX_WORDS) || 0));
  return balance >= words ? null : (balance ? 'BALANCE_TOO_LOW' : 'BALANCE_EMPTY');
}
function usageError(res, code) {
  const messages = {
    PREMIUM_BALANCE_TOO_LOW: 'আপনার অবশিষ্ট প্রিমিয়াম Cut ক্রেডিট দিয়ে এত বড় কাজ করা সম্ভব হচ্ছে না। কম শব্দ দিয়ে আবার চেষ্টা করুন অথবা নতুন প্যাকেজ নিন।',
    PREMIUM_BALANCE_EMPTY: 'আপনার প্রিমিয়াম Cut ক্রেডিট শেষ হয়ে গেছে। নতুন Premium প্যাকেজ নিন।',
    SUBSCRIPTION_EXPIRED: 'আপনার প্রিমিয়াম মেয়াদ শেষ হয়ে গেছে। নতুন Premium প্যাকেজ নিন।',
    BALANCE_TOO_LOW: 'আপনার অবশিষ্ট ফ্রি Cut ক্রেডিট দিয়ে এত বড় কাজ করা সম্ভব হচ্ছে না।',
    BALANCE_EMPTY: 'আপনার ফ্রি Cut ক্রেডিট শেষ হয়ে গেছে। Premium প্যাকেজ নিন।'
  };
  return json(res, 402, {code, error: messages[code] || 'ক্রেডিটের সমস্যা হয়েছে।'});
}
function defaultUser(device) {
  return {deviceId:device, modifyFree:MAX_WORDS, cutFree:MAX_WORDS, modifyPremium:0, cutPremium:0, everPremium:false, subscriptionExpiresAt:null};
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(CLIENT_SCRIPT);
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, {error:'Method not allowed'});
  }

  const device = deviceId(req);
  if (!device) return json(res, 400, {error:'Device ID সঠিক নয়।'});
  const action = req.body?.action;
  const d = db();
  const userRef = d.collection('users').doc(device);

  try {
    if (action === 'check') {
      const words = Number(req.body?.words);
      if (!Number.isInteger(words) || words < 1 || words > MAX_PER_CLICK) {
        return json(res, 400, {error:`১ থেকে ${MAX_PER_CLICK.toLocaleString('en-IN')} শব্দের মধ্যে দিন।`});
      }
      const token = crypto.randomUUID().replaceAll('-', '');
      const now = Date.now();
      const result = await d.runTransaction(async tx => {
        const snap = await tx.get(userRef);
        const user = snap.exists ? snap.data() : defaultUser(device);
        const lock = user.cutLock;
        if (lock?.token && Number(lock.expiresAtMs || 0) > now) return {busy:true};
        const code = balanceCode(user, words);
        if (code) return {code};
        const patch = {cutLock:{token, words, expiresAtMs:now + LOCK_MS}, updatedAt:FieldValue.serverTimestamp()};
        if (snap.exists) tx.update(userRef, patch);
        else tx.set(userRef, {...defaultUser(device), ...patch, createdAt:FieldValue.serverTimestamp()});
        return {token};
      });
      if (result.code) return usageError(res, result.code);
      if (result.busy) return json(res, 409, {code:'CUT_BUSY', error:'আপনার আরেকটি Cut কাজ চলছে। সেটি শেষ হলে আবার চেষ্টা করুন।'});
      return json(res, 200, {token:result.token, words, expiresInMs:LOCK_MS});
    }

    if (action === 'charge') {
      const token = String(req.body?.token || '');
      const words = Number(req.body?.words);
      if (!/^[a-f0-9]{32}$/.test(token) || !Number.isInteger(words) || words < 1 || words > MAX_PER_CLICK) {
        return json(res, 400, {error:'ক্রেডিট যাচাইয়ের তথ্য সঠিক নয়।'});
      }
      const receiptRef = d.collection('cutCharges').doc(token);
      const result = await d.runTransaction(async tx => {
        const receiptSnap = await tx.get(receiptRef);
        if (receiptSnap.exists) {
          const receipt = receiptSnap.data();
          if (receipt.deviceId !== device || receipt.words !== words) throw new Error('CHARGE_TOKEN_INVALID');
          return {charged:true, chargedFrom:receipt.chargedFrom, alreadyCharged:true};
        }
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists) throw new Error('CUT_LOCK_EXPIRED');
        const user = userSnap.data();
        const lock = user.cutLock;
        if (!lock || lock.token !== token || Number(lock.words) !== words || Number(lock.expiresAtMs || 0) < Date.now()) {
          throw new Error('CUT_LOCK_EXPIRED');
        }
        const code = balanceCode(user, words);
        if (code) throw new Error(code);
        let chargedFrom = 'free';
        const patch = {cutLock:null, updatedAt:FieldValue.serverTimestamp()};
        if (user.ownerAccess === true) chargedFrom = 'owner';
        else if (activePremium(user)) {
          patch.cutPremium = Math.max(0, Number(user.cutPremium) || 0) - words;
          chargedFrom = 'premium';
        } else {
          patch.cutFree = Math.min(MAX_WORDS, Math.max(0, Number(user.cutFree ?? MAX_WORDS) || 0)) - words;
          chargedFrom = 'free';
        }
        tx.update(userRef, patch);
        tx.set(receiptRef, {deviceId:device, words, chargedFrom, createdAt:FieldValue.serverTimestamp()});
        return {charged:true, chargedFrom, alreadyCharged:false};
      });
      return json(res, 200, result);
    }

    if (action === 'release') {
      const token = String(req.body?.token || '');
      if (!/^[a-f0-9]{32}$/.test(token)) return json(res, 400, {error:'Token সঠিক নয়।'});
      await d.runTransaction(async tx => {
        const snap = await tx.get(userRef);
        if (!snap.exists) return;
        const lock = snap.data().cutLock;
        if (lock?.token === token) tx.update(userRef, {cutLock:null, updatedAt:FieldValue.serverTimestamp()});
      });
      return json(res, 200, {released:true});
    }
    return json(res, 400, {error:'অজানা action।'});
  } catch (e) {
    const code = String(e?.message || 'SERVER_BUSY');
    if (['PREMIUM_BALANCE_TOO_LOW','PREMIUM_BALANCE_EMPTY','SUBSCRIPTION_EXPIRED','BALANCE_TOO_LOW','BALANCE_EMPTY'].includes(code)) return usageError(res, code);
    if (code === 'CUT_LOCK_EXPIRED') return json(res, 409, {code, error:'Cut ক্রেডিট সেশনটির মেয়াদ শেষ হয়েছে। আবার Cut চাপুন।'});
    if (code === 'CHARGE_TOKEN_INVALID') return json(res, 403, {code, error:'ক্রেডিট টোকেন যাচাই করা যায়নি।'});
    console.error('[offline-cut-billing] error', e);
    return json(res, 503, {code:'SERVER_BUSY', error:'সার্ভার সাময়িকভাবে ব্যস্ত। কিছুক্ষণ পরে আবার চেষ্টা করুন।'});
  }
}
