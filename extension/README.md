# Guest Pass WhatsApp Sender (Chrome extension)

Lets the Guest Pass admin panel send visitor passes through **your own WhatsApp Web**, one message at a time.
The panel decides who to send to, the random delay between messages and the daily limit; this extension only
opens each chat with the message typed in and presses Send.

## Install (once per computer)

1. In the admin panel, open **Bulk upload → Open send queue** and click **Download the extension**
   (or use this folder directly).
2. Unzip it.
3. In Chrome go to `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
4. Open <https://web.whatsapp.com> and log in with the number you want to send from.
5. Reload the send-queue page. "Auto-send" appears when the extension is detected.

## Use

- Keep the panel tab and the WhatsApp Web window open while sending. The extension opens WhatsApp Web in its own window.
- **Pause** stops after the current message. Reloading or closing the panel mid-send asks for confirmation first.
- Statuses: *Sent*, *Failed* (with the reason, e.g. "This number is not on WhatsApp"), or *To send*.

## Notes

- Works on the panel at `https://govind-scan.netlify.app` (and `http://localhost` for development).
  For another domain, add it to `host_permissions` and the first `content_scripts.matches` in `manifest.json`, then reload the extension.
- WhatsApp does not allow automated sending, so the sending number can be restricted or banned. Use a dedicated number,
  only message visitors who expect it, and keep sensible delays and a daily limit (Settings → WhatsApp sending).
- If WhatsApp Web changes its page and sending stops working, the selectors to update are at the top of `whatsapp.js`.
- After changing any file here, rebuild the download: `cd extension && zip -r ../public/guestpass-sender.zip .`
