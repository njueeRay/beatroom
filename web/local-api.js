'use strict';

// A local port can change owners while a practice tab is still open.
// Bind the document once. Do not renegotiate its library on a failed save.
globalThis.BeatroomAPI = (() => {
  const storage = document.querySelector?.('meta[name="beatroom-storage"]')?.content;
  function request(url, options = {}, digest) {
    if (!storage) return fetch(url, options); // Packaged offline player.
    const headers = new Headers(options.headers);
    headers.set('X-Beatroom-Storage', storage);
    if (digest) headers.set('X-Score-Digest', digest);
    return fetch(url, {...options, headers});
  }
  function link(url) {
    if (!storage) return url;
    return url + (url.includes('?') ? '&' : '?') + 'storage=' + encodeURIComponent(storage);
  }
  function belongsHere(query) {
    return !storage || !query.has('storage') || query.get('storage') === storage;
  }
  return Object.freeze({request, link, storage, belongsHere});
})();
