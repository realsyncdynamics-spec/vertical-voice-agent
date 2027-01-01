// Shared availability check. No microphone or Grok session on page load.
window.syncVoiceReady = (async () => {
  const endpoint = document.querySelector('meta[name="vva-voice-url"]')?.content;
  if (!endpoint || !endpoint.startsWith('wss://')) return null;
  try {
    const url = new URL(endpoint);
    url.protocol = 'https:';
    url.pathname = '/voice/ready';
    const res = await fetch(url, {credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(4500)});
    return res.ok && (await res.json()).ready === true ? endpoint : null;
  } catch { return null; }
})();
