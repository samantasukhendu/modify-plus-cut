import crypto from 'node:crypto';
import { db, json, deviceId, activePremium, FieldValue } from '../lib/server.js';

// GET serves the browser-side offline engine. POST is used ONLY for credit
// check/charge/release; story text is never accepted or stored here.
const CLIENT_SCRIPT = "(function () {\n  'use strict';\n\n  // Only these exact whole-word replacements are permitted.\n  const SPELLING_FIX = Object.freeze({\n    'ভূল':'ভুল', 'ভূলভাবে':'ভুলভাবে', 'ভূলবশত':'ভুলবশত', 'ব্যাবহার':'ব্যবহার',\n    'ব্যাবহারে':'ব্যবহারে', 'ব্যাবহারিক':'ব্যবহারিক', 'ব্যাবস্থা':'ব্যবস্থা', 'ব্যাবস্থাপনা':'ব্যবস্থাপনা',\n    'ব্যাবসা':'ব্যবসা', 'ব্যাবসায়':'ব্যবসায়', 'ব্যাবসায়ী':'ব্যবসায়ী', 'ব্যাবসায়ী':'ব্যবসায়ী',\n    'উচিৎ':'উচিত', 'উচিতো':'উচিত', 'মূহুর্ত':'মুহূর্ত', 'মুহুর্ত':'মুহূর্ত',\n    'পৃথিবি':'পৃথিবী', 'পৃথীবি':'পৃথিবী', 'পৃথীবী':'পৃথিবী', 'প্রতিযোগীতা':'প্রতিযোগিতা',\n    'সন্মান':'সম্মান', 'সন্মানিত':'সম্মানিত', 'সমন্ধ':'সম্বন্ধ', 'সমন্ধে':'সম্বন্ধে',\n    'সম্পর্কো':'সম্পর্কে', 'দায়ীত্ব':'দায়িত্ব', 'দায়ীত্ব':'দায়িত্ব', 'দায়িত্ব':'দায়িত্ব',\n    'দায়িত্বশীল':'দায়িত্বশীল', 'অবশই':'অবশ্যই', 'অবশ্যইই':'অবশ্যই', 'নিশ্চই':'নিশ্চয়ই',\n    'নিশ্চইভাবে':'নিশ্চিতভাবে', 'নিশ্চিতি':'নিশ্চিত', 'প্রয়োজন':'প্রয়োজন', 'প্রয়োজনীয়':'প্রয়োজনীয়',\n    'প্রয়োজনে':'প্রয়োজনে', 'প্রয়োজনীয়তা':'প্রয়োজনীয়তা', 'প্রয়োজনমত':'প্রয়োজনমতো', 'সাধারন':'সাধারণ',\n    'সাধারনত':'সাধারণত', 'সাধারনের':'সাধারণের', 'কারন':'কারণ', 'কারনে':'কারণে',\n    'কারনেই':'কারণেই', 'অনেকক্ষন':'অনেকক্ষণ', 'কিছুক্ষন':'কিছুক্ষণ', 'দীর্ঘক্ষন':'দীর্ঘক্ষণ',\n    'এক্ষন':'এখন', 'এখনোও':'এখনও', 'মাধ্যমো':'মাধ্যমে', 'পরিক্ষা':'পরীক্ষা',\n    'পরিক্ষায়':'পরীক্ষায়', 'পরিক্ষার':'পরীক্ষার', 'শিক্ষার্থীদে':'শিক্ষার্থীদের', 'শিক্ষার্থি':'শিক্ষার্থী',\n    'পরিবারেরর':'পরিবারের', 'অভিগ্গতা':'অভিজ্ঞতা', 'অভ্যর্থনাা':'অভ্যর্থনা', 'অনুভুতি':'অনুভূতি',\n    'অনুভুতির':'অনুভূতির', 'উপস্থিতিে':'উপস্থিতিতে', 'স্বাস্থ্যকরী':'স্বাস্থ্যকর', 'স্বাস্হ্য':'স্বাস্থ্য',\n    'স্বাস্হ্যকর':'স্বাস্থ্যকর', 'মুল':'মূল', 'মুলত':'মূলত', 'মুল্য':'মূল্য',\n    'মুল্যবান':'মূল্যবান', 'বিষয়':'বিষয়', 'বিষয়ে':'বিষয়ে', 'বিষয়টি':'বিষয়টি',\n    'বিষয়বস্তু':'বিষয়বস্তু', 'উদ্দেশ্য্য':'উদ্দেশ্য', 'উদ্দেশ্যেঃ':'উদ্দেশ্যে', 'অন্যন্য':'অন্যান্য',\n    'প্রথমতঃ':'প্রথমত', 'দ্বিতীয়':'দ্বিতীয়', 'দ্বিতীয়ত':'দ্বিতীয়ত', 'তৃতীয়':'তৃতীয়',\n    'চতুর্থ্য':'চতুর্থ', 'মহত্ব':'মহত্ত্ব', 'গুরুত্বপূর্ন':'গুরুত্বপূর্ণ', 'সম্পূর্ন':'সম্পূর্ণ',\n    'সম্পূর্নভাবে':'সম্পূর্ণভাবে', 'পুর্ন':'পূর্ণ', 'পুর্নাঙ্গ':'পূর্ণাঙ্গ', 'পরিপূর্ন':'পরিপূর্ণ',\n    'প্রতিশ্রুতিী':'প্রতিশ্রুতি', 'স্বাধিন':'স্বাধীন', 'স্বাধিনতা':'স্বাধীনতা', 'স্বাধীনতাঃ':'স্বাধীনতা',\n    'উপলব্দি':'উপলব্ধি', 'উপলব্ধী':'উপলব্ধি', 'বৈশিষ্ট':'বৈশিষ্ট্য', 'বৈশিষ্ঠ্য':'বৈশিষ্ট্য',\n    'দৃষ্টিভংগি':'দৃষ্টিভঙ্গি', 'সিদ্ধান্তো':'সিদ্ধান্তে', 'সীদ্ধান্ত':'সিদ্ধান্ত', 'পরিস্তিতি':'পরিস্থিতি',\n    'কৃতগ্গতা':'কৃতজ্ঞতা', 'উপকারীতা':'উপকারিতা', 'প্রতেক':'প্রত্যেক', 'অবশেসে':'অবশেষে',\n    'নির্দীষ্ট':'নির্দিষ্ট', 'অবহেলাা':'অবহেলা', 'উপলক্ষ্যে':'উপলক্ষে', 'সাক্ষাতকার':'সাক্ষাৎকার',\n    'আশির্বাদ':'আশীর্বাদ', 'আশির্বাদী':'আশীর্বাদী', 'আশির্বাদপুষ্ট':'আশীর্বাদপুষ্ট', 'দূর্বল':'দুর্বল',\n    'দূর্বলতা':'দুর্বলতা', 'দুর্বল্য':'দুর্বল', 'শ্রদ্ধাঞ্জলী':'শ্রদ্ধাঞ্জলি', 'অন্তরভুক্ত':'অন্তর্ভুক্ত',\n    'অন্তর্ভূক্ত':'অন্তর্ভুক্ত', 'অন্তরগত':'অন্তর্গত', 'পরবর্তিতে':'পরবর্তীতে', 'পূর্ববর্তি':'পূর্ববর্তী',\n    'অধিকারীত্ত্ব':'অধিকারত্ব', 'ব্যাক্তি':'ব্যক্তি', 'ব্যাক্তিগত':'ব্যক্তিগত', 'ব্যাক্তিত্ব':'ব্যক্তিত্ব',\n    'ব্যাক্তির':'ব্যক্তির', 'ব্যাতিক্রম':'ব্যতিক্রম', 'ব্যাতিক্রমী':'ব্যতিক্রমী', 'ব্যবস্হা':'ব্যবস্থা',\n    'ব্যবস্হাপনা':'ব্যবস্থাপনা', 'প্রতিস্ঠান':'প্রতিষ্ঠান', 'প্রতিস্ঠিত':'প্রতিষ্ঠিত', 'প্রতিষ্টান':'প্রতিষ্ঠান',\n    'অবস্হান':'অবস্থান', 'আশ্চর্য্য':'আশ্চর্য', 'বিস্ময়কর':'বিস্ময়কর', 'বিস্বস্ত':'বিশ্বস্ত',\n    'বিশ্বাষ':'বিশ্বাস', 'বিশ্বাষী':'বিশ্বাসী', 'মুহুর্তে':'মুহূর্তে', 'মূহুর্তে':'মুহূর্তে',\n    'চিরস্থায়ি':'চিরস্থায়ী', 'চিরস্থায়ি':'চিরস্থায়ী', 'স্থায়ি':'স্থায়ী', 'অস্থায়ি':'অস্থায়ী',\n    'অস্থায়ি':'অস্থায়ী', 'দায়বদ্ধ':'দায়বদ্ধ', 'দায়বদ্ধতা':'দায়বদ্ধতা', 'উপযোগীতা':'উপযোগিতা',\n    'কার্যকারীতা':'কার্যকারিতা', 'কার্যকারি':'কার্যকরী', 'অনুমতিী':'অনুমতি', 'অনুমোতি':'অনুমতি',\n    'অনুমদন':'অনুমোদন', 'অনুমদিত':'অনুমোদিত', 'দূর্ঘটনা':'দুর্ঘটনা', 'দূর্ঘটনায়':'দুর্ঘটনায়',\n    'দূর্ভাগ্য':'দুর্ভাগ্য', 'অসাধারন':'অসাধারণ', 'সুন্দর্য':'সৌন্দর্য', 'সৌন্দর্য্য':'সৌন্দর্য',\n    'সৌন্দর্যতা':'সৌন্দর্য', 'বিনোদনমুলক':'বিনোদনমূলক', 'প্রাণীজগত':'প্রাণিজগৎ', 'প্রানী':'প্রাণী',\n    'প্রানিজগৎ':'প্রাণিজগৎ', 'দৃষ্টিকোন':'দৃষ্টিকোণ', 'অর্থনৈতীক':'অর্থনৈতিক', 'রাজনৈতীক':'রাজনৈতিক',\n    'সাংস্কিতিক':'সাংস্কৃতিক', 'মানষিকতা':'মানসিকতা', 'শারিরীক':'শারীরিক', 'মানবীকতা':'মানবিকতা',\n    'সংবেদণশীল':'সংবেদনশীল', 'সর্বাঙ্গীন':'সর্বাঙ্গীণ', 'সর্বাঙ্গিন':'সর্বাঙ্গীণ', 'অভ্যন্তরীন':'অভ্যন্তরীণ',\n    'অভ্যন্তরিন':'অভ্যন্তরীণ', 'বহিঃবিশ্ব':'বহির্বিশ্ব', 'বর্হিবিশ্ব':'বহির্বিশ্ব', 'আন্তজাতিক':'আন্তর্জাতিক',\n    'উদ্বিগ্ন্য':'উদ্বিগ্ন', 'নিরব':'নীরব', 'নিরবতা':'নীরবতা', 'অপ্রতাশিত':'অপ্রত্যাশিত',\n    'সৌজন্যতা':'সৌজন্য', 'উপস্হিত':'উপস্থিত', 'সম্মুখিন':'সম্মুখীন', 'মুখমুখি':'মুখোমুখি',\n    'দুরত্ব':'দূরত্ব', 'অবিচল্য':'অবিচল', 'উপেক্ষাা':'উপেক্ষা', 'অস্হির':'অস্থির',\n    'অস্থির্য':'অস্থির', 'অস্হায়ী':'অস্থায়ী', 'স্হায়ী':'স্থায়ী', 'স্হান':'স্থান',\n    'স্হানীয়':'স্থানীয়', 'স্থানিয়':'স্থানীয়', 'স্থানীয়':'স্থানীয়', 'পরিচয়':'পরিচয়',\n    'পরিচয়ে':'পরিচয়ে', 'পরিচয়পত্র':'পরিচয়পত্র', 'পরিচিতী':'পরিচিতি', 'অভিনন্দন্':'অভিনন্দন',\n    'শুভেচ্ছাা':'শুভেচ্ছা', 'সাহাজ্য':'সাহায্য', 'সহযোগীতা':'সহযোগিতা', 'দ্বায়িত্ব':'দায়িত্ব',\n    'দায়িত্ববান':'দায়িত্ববান', 'অর্থাত':'অর্থাৎ', 'অন্যথায়':'অন্যথায়', 'পর্যবেক্ষন':'পর্যবেক্ষণ',\n    'পর্যালোচোনা':'পর্যালোচনা', 'বিশ্লেষন':'বিশ্লেষণ', 'সংশ্লিস্ট':'সংশ্লিষ্ট', 'প্রাসংগিক':'প্রাসঙ্গিক',\n    'সামঞ্জস্যতা':'সামঞ্জস্য', 'সমন্বয়':'সমন্বয়', 'উন্নয়ন':'উন্নয়ন', 'উন্নতী':'উন্নতি',\n    'অগ্রগতিী':'অগ্রগতি', 'পরিবর্তীত':'পরিবর্তিত', 'প্রভাবশালি':'প্রভাবশালী', 'অপরিহার্য্য':'অপরিহার্য',\n    'অনিবার্য্য':'অনিবার্য', 'আবশ্যকিয়':'আবশ্যকীয়', 'অত্যাধিক':'অত্যধিক', 'অত্যাধিকভাবে':'অত্যধিকভাবে',\n    'অত্যান্ত':'অত্যন্ত', 'অত্যান্তই':'অত্যন্তই', 'নিয়মিত':'নিয়মিত', 'নিয়মাবলী':'নিয়মাবলি',\n    'নিয়মাবলি':'নিয়মাবলি', 'বিবরনী':'বিবরণী', 'প্রয়োজনবোধে':'প্রয়োজনবোধে',\n  });\n\n  const SPEECH_VERBS = '(?:বলল|বললো|বললেন|বলে উঠল|বলে উঠলেন|জিজ্ঞেস করল|জিজ্ঞেস করলেন|জিজ্ঞাসা করল|জিজ্ঞাসা করলেন|শুধাল|শুধালো|শুধালেন|প্রশ্ন করল|প্রশ্ন করলেন|উত্তর দিল|উত্তর দিলেন|জবাব দিল|জবাব দিলেন|চিৎকার করল|চিৎকার করে উঠল|ফিসফিস করল|ফিসফিস করে বলল|মন্তব্য করল|মন্তব্য করলেন|জানাল|জানালেন|হেসে বলল|হেসে বললেন|কাঁদতে কাঁদতে বলল|ডেকে বলল|বলে উঠল|উচ্চারণ করল|মৃদু স্বরে বলল|কঠোর স্বরে বলল)';\n  const LABEL_RE = /^\\s*([^:\\n]{1,60})\\s*:\\s*(.*)$/u;\n  const HEADING_RE = /^\\s*#/u;\n  const META_RE = /^\\s*(?:লেখক|লেখিকা|রচয়িতা|রচয়িতা|পর্ব|অধ্যায়|অধ্যায়|episode|chapter)\\s*[:：]/iu;\n  const STOP = new Set(['সে','তিনি','তারা','আমি','তুমি','আপনি','তোমরা','আপনারা','মেয়েটি','মেয়েটি','ছেলেটি','লোকটি','মহিলাটি','পুরুষটি','তখন','হঠাৎ','এরপর','পরে','আবার','অবশেষে','তৎক্ষণাৎ','সঙ্গে সঙ্গে','একথা','একটু','ধীরে','মৃদু','জোরে','রাগে','হেসে','কাঁদতে']);\n  const esc = s => s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');\n\n  function fixSpelling(s) {\n    let out = s;\n    for (const [wrong, right] of Object.entries(SPELLING_FIX)) {\n      const re = new RegExp('(^|[^\\\\p{L}\\\\p{N}])' + esc(wrong) + '(?=$|[^\\\\p{L}\\\\p{N}])', 'gu');\n      out = out.replace(re, (_, left) => left + right);\n    }\n    return out;\n  }\n  function clean(s) { return s.replace(/^[ \\t]+|[ \\t]+$/gu, ''); }\n  function quoteRanges(line) {\n    const out = []; let pos = 0;\n    while (pos < line.length) {\n      const a = line.indexOf('“', pos);\n      if (a < 0) { if (pos < line.length) out.push({type:'plain', text:line.slice(pos)}); break; }\n      const b = line.indexOf('”', a + 1);\n      if (b < 0) { out.push({type:'plain', text:line.slice(pos)}); break; }\n      if (a > pos) out.push({type:'plain', text:line.slice(pos, a)});\n      out.push({type:'dialogue', text:line.slice(a, b + 1), inner:line.slice(a + 1, b)});\n      pos = b + 1;\n    }\n    return out;\n  }\n  function extractCandidates(text) {\n    const names = new Set();\n    const labelLines = text.split(/\\r?\\n/u);\n    for (const line of labelLines) {\n      const m = line.match(LABEL_RE);\n      if (m && !/^(কথক|বর্ণনাকারী|লেখক|লেখিকা|পর্ব|অধ্যায়|অধ্যায়)$/u.test(m[1].trim()) && !META_RE.test(line)) {\n        const label = clean(m[1]);\n        if (/^[\\p{L}\\p{M}][\\p{L}\\p{M} .’'-]{0,35}$/u.test(label)) names.add(label);\n      }\n    }\n    const token = '[\\\\p{L}][\\\\p{L}\\\\p{M}.’\\'-]*';\n    const re = new RegExp('(' + token + '(?:\\\\s+' + token + '){0,2})\\\\s+' + SPEECH_VERBS, 'gu');\n    for (const m of text.matchAll(re)) {\n      let parts = m[1].trim().split(/\\s+/u);\n      while (parts.length && STOP.has(parts[0])) parts.shift();\n      if (parts.length > 2) parts = parts.slice(-2);\n      const candidate = parts.join(' ');\n      if (candidate && candidate.length <= 40 && !STOP.has(candidate)) names.add(candidate);\n    }\n    return [...names].sort((a,b) => b.length - a.length);\n  }\n  function findSpeaker(context, names) {\n    let best = null;\n    for (const name of names) {\n      const re1 = new RegExp(esc(name) + '\\\\s+' + SPEECH_VERBS, 'gu');\n      const re2 = new RegExp(SPEECH_VERBS + '\\\\s+' + esc(name), 'gu');\n      for (const re of [re1,re2]) {\n        const m = re.exec(context);\n        if (m) {\n          const pos = m.index;\n          const score = Math.abs(context.indexOf('“') >= 0 ? context.indexOf('“') - pos : context.length - pos);\n          if (!best || score < best.score) best = {name,score};\n        }\n      }\n    }\n    return best && best.name;\n  }\n  function modifyStoryOffline(source) {\n    if (typeof source !== 'string' || !source.trim()) return '';\n    const text = fixSpelling(source).replace(/\\r\\n?/gu, '\\n');\n    const lines = text.split('\\n');\n    const knownNames = extractCandidates(text);\n    const blocks = [];\n    let previousSpeaker = null;\n    let inParagraph = false;\n\n    for (let i = 0; i < lines.length; i++) {\n      const raw = lines[i];\n      const line = clean(raw);\n      if (!line) { inParagraph = false; previousSpeaker = null; continue; }\n      if (HEADING_RE.test(line) || META_RE.test(line)) {\n        blocks.push({type:'fixed', text:line});\n        inParagraph = false; previousSpeaker = null; continue;\n      }\n\n      let content = line;\n      let explicit = null;\n      const label = line.match(LABEL_RE);\n      if (label && !META_RE.test(line)) {\n        const labelName = label[1].trim();\n        content = label[2];\n        if (/^(কথক|বর্ণনাকারী)$/u.test(labelName)) {\n          blocks.push({type:'narration', text:content});\n          inParagraph = true;\n          continue;\n        }\n        explicit = labelName;\n      }\n      const parts = quoteRanges(content);\n      const quoteParts = parts.filter(p => p.type === 'dialogue');\n      if (!quoteParts.length) {\n        if (explicit) {\n          blocks.push({type:'dialogue', speaker:explicit, text:content});\n          previousSpeaker = explicit;\n        } else {\n          blocks.push({type:'narration', text:line});\n        }\n        inParagraph = true;\n        continue;\n      }\n\n      const context = [lines[i-1] || '', raw, lines[i+1] || ''].join(' ');\n      const inferred = explicit || findSpeaker(context, knownNames) || (inParagraph ? previousSpeaker : null);\n      for (const p of parts) {\n        if (!clean(p.text).trim()) continue;\n        if (p.type === 'dialogue') {\n          blocks.push({type:'dialogue', speaker:inferred || 'অজ্ঞাত বক্তা', text:p.text});\n          if (inferred) previousSpeaker = inferred;\n        } else {\n          blocks.push({type:'narration', text:p.text});\n        }\n      }\n      inParagraph = true;\n    }\n\n    const out = []; let narrator = '';\n    const flush = () => { const n = clean(narrator); if (n) out.push('কথক: ' + n); narrator = ''; };\n    for (const b of blocks) {\n      if (b.type === 'narration') narrator += (narrator ? ' ' : '') + clean(b.text);\n      else if (b.type === 'dialogue') { flush(); if (clean(b.text)) out.push((b.speaker || 'অজ্ঞাত বক্তা') + ': ' + clean(b.text)); }\n      else { flush(); out.push(b.text); }\n    }\n    flush();\n    return out.join('\\n\\n');\n  }\n\n  async function billing(action, payload) {\n    const device = typeof window.getDeviceId === 'function' ? window.getDeviceId() : (localStorage.getItem('mpc_device_id') || '');\n    const response = await fetch('/api/modify', {\n      method:'POST', credentials:'same-origin',\n      headers:{'Content-Type':'application/json','X-Device-ID':device},\n      body:JSON.stringify({action, ...payload})\n    });\n    let data = {}; try { data = await response.json(); } catch (_) {}\n    if (!response.ok) { const e = new Error(data.error || 'ক্রেডিট যাচাই করা যায়নি।'); e.code = data.code || ''; e.status = response.status; throw e; }\n    return data;\n  }\n  function wordCount(s) { return (String(s || '').trim().match(/\\S+/gu) || []).length; }\n  function premiumRedirect(message) {\n    if (typeof window.openPage === 'function') window.openPage('premium');\n    alert(message || 'আপনার Modify ক্রেডিট শেষ। Premium প্যাকেজ নিন।');\n  }\n  async function runOfflineModify() {\n    const pendingRaw = sessionStorage.getItem('mpc_modify_pending_charge');\n    if (pendingRaw) {\n      try {\n        const pending = JSON.parse(pendingRaw);\n        await billing('charge', {token:pending.token, words:pending.words});\n        sessionStorage.removeItem('mpc_modify_pending_charge');\n        if (typeof window.refreshUsage === 'function') await window.refreshUsage();\n      } catch (pendingError) {\n        alert('আগের Modify-এর ক্রেডিট নিশ্চিত করা বাকি আছে। ইন্টারনেট চালু রেখে আবার চেষ্টা করুন। ' + (pendingError.message || ''));\n        return;\n      }\n    }\n    const input = document.getElementById('modifyInput');\n    const output = document.getElementById('modifyResult');\n    const box = document.getElementById('modifyResultBox');\n    const count = document.getElementById('modifyCount');\n    const btn = document.getElementById('modifyRunBtn');\n    if (!input || !output || !btn) return;\n    const source = input.value;\n    if (!source.trim()) return alert('Please paste your story first.');\n    const words = wordCount(source);\n    if (words > 15000) return alert('এক ক্লিকে সর্বোচ্চ ১৫,০০০ শব্দ দেওয়া যাবে।');\n\n    const previousText = btn.textContent;\n    let token = null;\n    let chargeAttempted = false;\n    btn.disabled = true; btn.textContent = 'Checking credits…'; input.disabled = true;\n    box.classList.remove('hidden'); output.textContent = ''; count.textContent = '';\n    try {\n      // Only the word count is sent. Story text never leaves this browser.\n      const check = await billing('check', {words});\n      token = check.token;\n      btn.textContent = 'Offline modifying…';\n      await new Promise(resolve => setTimeout(resolve, 0));\n      const result = modifyStoryOffline(source);\n      if (!result) throw new Error('গল্প Modify করা যায়নি।');\n      output.textContent = result;\n      count.textContent = `Input: ${words.toLocaleString()} words · Output: ${wordCount(result).toLocaleString()} words`;\n      box.classList.remove('hidden');\n      btn.textContent = 'Saving credits…';\n      // Idempotent server-side charge; no story content is included.\n      chargeAttempted = true;\n      let charged;\n      try { charged = await billing('charge', {token, words}); }\n      catch (chargeError) {\n        if (!chargeError.status || chargeError.status >= 500) {\n          sessionStorage.setItem('mpc_modify_pending_charge', JSON.stringify({token, words}));\n          const pending = new Error('গল্পটি অফলাইনে তৈরি হয়েছে। কিন্তু ক্রেডিট সার্ভারে নিশ্চিত করা যায়নি। ইন্টারনেট চালু রেখে Modify চাপলে শুধু ক্রেডিট নিশ্চিত হবে; গল্প আবার পাঠানো হবে না।');\n          pending.code = 'CHARGE_PENDING';\n          throw pending;\n        }\n        throw chargeError;\n      }\n      if (typeof window.refreshUsage === 'function') await window.refreshUsage();\n      if (charged.chargedFrom === 'premium') btn.title = 'Premium credits used';\n      else if (charged.chargedFrom === 'owner') btn.title = 'Owner access';\n      else btn.title = 'Free credits used';\n    } catch (e) {\n      if (token && (!chargeAttempted || (e.status && e.status < 500))) {\n        try { await billing('release', {token}); } catch (_) {}\n      }\n      if (e.code === 'CHARGE_PENDING') {\n        alert(e.message);\n      } else {\n        if (e.status === 402 || /BALANCE|SUBSCRIPTION_EXPIRED/.test(e.code || '')) premiumRedirect(e.message);\n        else alert(e.message || 'Modify সম্পন্ন করা যায়নি।');\n        output.textContent = '';\n      }\n    } finally {\n      input.disabled = false; btn.disabled = false; btn.textContent = previousText || 'Modify Now';\n    }\n  }\n\n  const oldRunAI = typeof window.runAI === 'function' ? window.runAI.bind(window) : null;\n  window.ModifyPlusCutOffline = Object.freeze({modifyStoryOffline, SPELLING_FIX});\n  window.runAI = function (feature) {\n    if (feature === 'modify') return runOfflineModify();\n    if (oldRunAI) return oldRunAI(feature);\n  };\n\n  // Clear only the selected result; never clear the story input.\n  window.clearResult = function (feature) {\n    if (feature !== 'modify' && feature !== 'cut') return;\n    const output = document.getElementById(feature + 'Result');\n    const count = document.getElementById(feature + 'Count');\n    const box = document.getElementById(feature + 'ResultBox');\n    const input = document.getElementById(feature + 'Input');\n    const runButton = document.getElementById(feature + 'RunBtn');\n    if (output) output.textContent = '';\n    if (count) count.textContent = '';\n    if (box) box.classList.add('hidden');\n    try {\n      const saved = JSON.parse(localStorage.getItem('mpc_saved_' + feature) || '{}');\n      localStorage.setItem('mpc_saved_' + feature, JSON.stringify({input: input ? input.value : (saved.input || '')}));\n      localStorage.removeItem('mpc_job_' + feature);\n    } catch (_) {}\n    if (input) input.readOnly = false;\n    if (runButton) runButton.disabled = false;\n  };\n})();\n";
const MAX_WORDS = 20000;
const LOCK_MS = 60 * 60 * 1000;

function balanceCode(user, words) {
  if (user.ownerAccess === true) return null;
  if (activePremium(user)) {
    const balance = Math.max(0, Number(user.modifyPremium) || 0);
    return balance >= words ? null : (balance ? 'PREMIUM_BALANCE_TOO_LOW' : 'PREMIUM_BALANCE_EMPTY');
  }
  if (user.everPremium) return 'SUBSCRIPTION_EXPIRED';
  const balance = Math.min(MAX_WORDS, Math.max(0, Number(user.modifyFree ?? MAX_WORDS) || 0));
  return balance >= words ? null : (balance ? 'BALANCE_TOO_LOW' : 'BALANCE_EMPTY');
}
function usageError(res, code) {
  const messages = {
    PREMIUM_BALANCE_TOO_LOW: 'আপনার অবশিষ্ট প্রিমিয়াম Modify ক্রেডিট দিয়ে এত বড় কাজ করা সম্ভব হচ্ছে না। কম শব্দ দিয়ে আবার চেষ্টা করুন অথবা নতুন প্যাকেজ নিন।',
    PREMIUM_BALANCE_EMPTY: 'আপনার প্রিমিয়াম Modify ক্রেডিট শেষ হয়ে গেছে। নতুন Premium প্যাকেজ নিন।',
    SUBSCRIPTION_EXPIRED: 'আপনার প্রিমিয়াম মেয়াদ শেষ হয়ে গেছে। নতুন Premium প্যাকেজ নিন।',
    BALANCE_TOO_LOW: 'আপনার অবশিষ্ট ফ্রি Modify ক্রেডিট দিয়ে এত বড় কাজ করা সম্ভব হচ্ছে না।',
    BALANCE_EMPTY: 'আপনার ফ্রি Modify ক্রেডিট শেষ হয়ে গেছে। Premium প্যাকেজ নিন।'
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
      if (!Number.isInteger(words) || words < 1 || words > MAX_WORDS) {
        return json(res, 400, {error:`১ থেকে ${MAX_WORDS.toLocaleString('en-IN')} শব্দের মধ্যে দিন।`});
      }
      const token = crypto.randomUUID().replaceAll('-', '');
      const now = Date.now();
      const result = await d.runTransaction(async tx => {
        const snap = await tx.get(userRef);
        const user = snap.exists ? snap.data() : defaultUser(device);
        const lock = user.modifyLock;
        if (lock?.token && Number(lock.expiresAtMs || 0) > now) return {busy:true};
        const code = balanceCode(user, words);
        if (code) return {code};
        const patch = {modifyLock:{token, words, expiresAtMs:now + LOCK_MS}, updatedAt:FieldValue.serverTimestamp()};
        if (snap.exists) tx.update(userRef, patch);
        else tx.set(userRef, {...defaultUser(device), ...patch, createdAt:FieldValue.serverTimestamp()});
        return {token};
      });
      if (result.code) return usageError(res, result.code);
      if (result.busy) return json(res, 409, {code:'MODIFY_BUSY', error:'আপনার আরেকটি Modify কাজ চলছে। সেটি শেষ হলে আবার চেষ্টা করুন।'});
      return json(res, 200, {token:result.token, words, expiresInMs:LOCK_MS});
    }

    if (action === 'charge') {
      const token = String(req.body?.token || '');
      const words = Number(req.body?.words);
      if (!/^[a-f0-9]{32}$/.test(token) || !Number.isInteger(words) || words < 1 || words > MAX_WORDS) {
        return json(res, 400, {error:'ক্রেডিট যাচাইয়ের তথ্য সঠিক নয়।'});
      }
      const receiptRef = d.collection('modifyCharges').doc(token);
      const result = await d.runTransaction(async tx => {
        const receiptSnap = await tx.get(receiptRef);
        if (receiptSnap.exists) {
          const receipt = receiptSnap.data();
          if (receipt.deviceId !== device || receipt.words !== words) throw new Error('CHARGE_TOKEN_INVALID');
          return {charged:true, chargedFrom:receipt.chargedFrom, alreadyCharged:true};
        }
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists) throw new Error('MODIFY_LOCK_EXPIRED');
        const user = userSnap.data();
        const lock = user.modifyLock;
        if (!lock || lock.token !== token || Number(lock.words) !== words || Number(lock.expiresAtMs || 0) < Date.now()) {
          throw new Error('MODIFY_LOCK_EXPIRED');
        }
        const code = balanceCode(user, words);
        if (code) throw new Error(code);
        let chargedFrom = 'free';
        const patch = {modifyLock:null, updatedAt:FieldValue.serverTimestamp()};
        if (user.ownerAccess === true) chargedFrom = 'owner';
        else if (activePremium(user)) {
          patch.modifyPremium = Math.max(0, Number(user.modifyPremium) || 0) - words;
          chargedFrom = 'premium';
        } else {
          patch.modifyFree = Math.min(MAX_WORDS, Math.max(0, Number(user.modifyFree ?? MAX_WORDS) || 0)) - words;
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
        const lock = snap.data().modifyLock;
        if (lock?.token === token) tx.update(userRef, {modifyLock:null, updatedAt:FieldValue.serverTimestamp()});
      });
      return json(res, 200, {released:true});
    }
    return json(res, 400, {error:'অজানা action।'});
  } catch (e) {
    const code = String(e?.message || 'SERVER_BUSY');
    if (['PREMIUM_BALANCE_TOO_LOW','PREMIUM_BALANCE_EMPTY','SUBSCRIPTION_EXPIRED','BALANCE_TOO_LOW','BALANCE_EMPTY'].includes(code)) return usageError(res, code);
    if (code === 'MODIFY_LOCK_EXPIRED') return json(res, 409, {code, error:'Modify ক্রেডিট সেশনটির মেয়াদ শেষ হয়েছে। আবার Modify চাপুন।'});
    if (code === 'CHARGE_TOKEN_INVALID') return json(res, 403, {code, error:'ক্রেডিট টোকেন যাচাই করা যায়নি।'});
    console.error('[offline-modify-billing] error', e);
    return json(res, 503, {code:'SERVER_BUSY', error:'সার্ভার সাময়িকভাবে ব্যস্ত। কিছুক্ষণ পরে আবার চেষ্টা করুন।'});
  }
}
