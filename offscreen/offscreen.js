// K Trading Timer — plays alert tones with Web Audio (no sound files needed).
// Lives in an offscreen document because a service worker cannot play audio.

import { playTone } from '../js/sound.js';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen' || message.type !== 'kt:play') return false;
  playTone(message.kind).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
  return true;
});
