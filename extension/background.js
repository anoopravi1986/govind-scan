// Opens the WhatsApp Web chat for a number with the message typed in, then asks
// whatsapp.js (running inside WhatsApp Web) to press Send and report the result.

const WA = 'https://web.whatsapp.com';
let waTabId = null;
let busy = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWhatsAppTab() {
  if (waTabId !== null) {
    try {
      const t = await chrome.tabs.get(waTabId);
      if (t && t.url && t.url.startsWith(WA)) return t;
    } catch {}
  }
  const [existing] = await chrome.tabs.query({ url: WA + '/*' });
  if (existing) {
    waTabId = existing.id;
    return existing;
  }
  // Open WhatsApp Web in its own window so both it and the panel stay visible.
  const win = await chrome.windows.create({ url: WA, focused: false, width: 1000, height: 800 });
  const tab = win.tabs[0];
  waTabId = tab.id;
  return tab;
}

function waitForLoad(tabId, timeoutMs = 45000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(ok);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function sendOne(phone, text) {
  if (busy) return { ok: false, error: 'Already sending another message' };
  busy = true;
  try {
    const tab = await getWhatsAppTab();
    const url = `${WA}/send?phone=${phone}&text=${encodeURIComponent(text)}`;
    const loaded = waitForLoad(tab.id);
    await chrome.tabs.update(tab.id, { url });
    if (!(await loaded)) return { ok: false, error: 'WhatsApp Web did not load in time' };

    // The content script needs a moment after load; keep asking until it answers.
    const until = Date.now() + 90000;
    while (Date.now() < until) {
      try {
        const res = await chrome.tabs.sendMessage(tab.id, { type: 'send', phone });
        if (res) return res;
      } catch {
        // content script not ready yet
      }
      await sleep(1000);
    }
    return { ok: false, error: 'WhatsApp Web did not respond' };
  } catch (err) {
    return { ok: false, fatal: true, error: String(err && err.message ? err.message : err) };
  } finally {
    busy = false;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'sendOne') {
    sendOne(msg.phone, msg.text).then(sendResponse);
    return true; // async response
  }
  return false;
});
