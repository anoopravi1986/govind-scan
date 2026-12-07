// Runs on the Guest Pass admin panel. Relays requests between the page and the extension.
(() => {
  const VERSION = chrome.runtime.getManifest().version;

  const reply = (reqId, res) => window.postMessage({ source: 'gp-ext', reqId, res }, window.location.origin);

  window.addEventListener('message', async (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const msg = e.data;
    if (!msg || msg.source !== 'gp-panel' || !msg.reqId) return;

    if (msg.type === 'ping') return reply(msg.reqId, { ok: true, version: VERSION });

    if (msg.type === 'sendOne') {
      const phone = String(msg.phone || '').replace(/\D/g, '');
      const text = String(msg.text || '').slice(0, 2000);
      if (phone.length < 8 || phone.length > 15 || !text) return reply(msg.reqId, { ok: false, error: 'Invalid number or empty message' });
      try {
        const res = await chrome.runtime.sendMessage({ type: 'sendOne', phone, text });
        reply(msg.reqId, res || { ok: false, error: 'No answer from the extension' });
      } catch (err) {
        reply(msg.reqId, { ok: false, fatal: true, error: 'Extension error: ' + (err && err.message ? err.message : err) });
      }
    }
  });

  // Let the panel know the extension is installed.
  window.postMessage({ source: 'gp-ext', type: 'hello', version: VERSION }, window.location.origin);
})();
