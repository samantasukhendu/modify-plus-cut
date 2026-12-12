import { db, json, deviceId } from '../lib/server.js';
import modify from './modify.js';
import cut from './cut.js';

// শুধু Router: নিজে কোনো কাজ করে না, সঠিক ফাইলে পাঠায়।
export default async function handler(req, res) {
  let feature = req.body?.feature;

  // 'start' ছাড়া বাকি action-এ কাজটি কোন ফিচারের, তা job থেকে জানা হয়।
  if (req.method === 'POST' && req.body?.action !== 'start' && deviceId(req)) {
    const jobId = String(req.body?.jobId || '');

    if (/^[a-f0-9]{32}$/.test(jobId)) {
      try {
        const s = await db().collection('aiJobs').doc(jobId).get();
        if (s.exists) feature = s.data().feature;
      } catch (e) {
        console.error('[ai-jobs] router error', e);
        return json(res, 503, { code: 'SERVER_BUSY', error: 'সার্ভার সাময়িকভাবে ব্যস্ত। কিছুক্ষণ পরে আবার চেষ্টা করুন।' });
      }
    }
  }

  return feature === 'cut' ? cut(req, res) : modify(req, res);
}
