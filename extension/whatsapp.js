// Runs inside WhatsApp Web. When asked, waits for the chat opened by the
// /send?phone=…&text=… link, presses Send, and reports back.
//
// WhatsApp Web changes its page from time to time. If sending stops working,
// the selectors below are the place to update.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isLoginScreen() {
  return !!document.querySelector(
    'canvas[aria-label*="Scan" i], canvas[aria-label*="QR" i], [data-ref] canvas, [data-testid="qrcode"]'
  );
}

function invalidNumberPopup() {
  const dialogs = document.querySelectorAll('[role="dialog"], [data-animate-modal-popup="true"]');
  for (const d of dialogs) {
    const t = (d.textContent || '').toLowerCase();
    if (t.includes('invalid') || t.includes('not on whatsapp') || t.includes("isn't on whatsapp")) return d;
  }
  return null;
}

function composeBox() {
  return (
    document.querySelector('footer div[contenteditable="true"]') ||
    document.querySelector('#main div[contenteditable="true"][role="textbox"]')
  );
}

function sendButton() {
  const footer = document.querySelector('footer') || document;
  const byLabel = footer.querySelector('button[aria-label="Send"], [role="button"][aria-label="Send"]');
  if (byLabel) return byLabel;
  const icon = footer.querySelector('[data-icon="send"], [data-icon="wds-ic-send-filled"], [data-icon*="send" i]');
  return icon ? icon.closest('button, [role="button"]') || icon : null;
}

async function sendCurrentChat(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (isLoginScreen()) {
      return { ok: false, fatal: true, error: 'WhatsApp Web is not logged in. Open web.whatsapp.com and scan the QR code first.' };
    }
    const popup = invalidNumberPopup();
    if (popup) {
      const btn = popup.querySelector('button, [role="button"]');
      if (btn) btn.click();
      return { ok: false, error: 'This number is not on WhatsApp' };
    }
    const box = composeBox();
    const btn = sendButton();
    if (box && btn && (box.textContent || '').trim()) {
      btn.click();
      // Wait until the box is cleared, i.e. the message went out.
      const sentBy = Date.now() + 10000;
      while (Date.now() < sentBy) {
        await sleep(300);
        const b = composeBox();
        if (!b || !(b.textContent || '').trim()) {
          await sleep(1500);
          return { ok: true };
        }
      }
      return { ok: false, error: 'Send was pressed but the message did not leave the box' };
    }
    await sleep(500);
  }
  return { ok: false, error: 'Timed out waiting for the chat to open' };
}

let running = false;
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'send') return false;
  if (running) {
    sendResponse(null); // already working on it; background will ask again
    return false;
  }
  running = true;
  sendCurrentChat()
    .then(sendResponse)
    .finally(() => { running = false; });
  return true;
});
