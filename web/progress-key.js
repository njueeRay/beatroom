'use strict';

// This namespace also works with existing browser profiles. Keep the old
// stand-alone legacy export page self-contained for older installations.
const ProgressKeys = (() => {
  const storage = globalThis.BeatroomAPI?.storage;
  const practice = id => 'local-drum-practice/v1/' + id;
  const last = 'studio/last-song';

  // Browsing never claims legacy data. On the first song open, leave the
  // original keys with their owner and give other libraries private records.
  function scoped(key, ownerKey, claim) {
    if (!storage) return key;
    try {
      let owner = localStorage.getItem(ownerKey);
      if (!owner) {
        // The previous build already recorded the song owner, but shared
        // its recent list. Keep that list with the last known song library.
        if (ownerKey === last + '/owner') {
          const previous = localStorage.getItem(last);
          if (previous) owner = localStorage.getItem(practice(previous) + '/owner');
        }
        if (claim) {
          localStorage.setItem(ownerKey, owner || storage);
          owner = localStorage.getItem(ownerKey);
        }
      }
      if (owner === storage || (!owner && !claim)) return key;
    } catch { /* Never overwrite an unidentifiable legacy record. */ }
    return key + '/' + storage;
  }
  function lastSong() {
    try { return localStorage.getItem(scoped(last,last+'/owner',false)); }
    catch { return null; }
  }
  const played = id => scoped('studio/played-at/'+id,last+'/owner',false);
  function remember(id) {
    try {
      localStorage.setItem(scoped(last,last+'/owner',true),id);
      localStorage.setItem(played(id),String(Date.now()));
    } catch { /* Optional recents must never prevent playback. */ }
  }
  return Object.freeze({
    song: (id, claim = true) => id ? scoped(practice(id),practice(id)+'/owner',claim) : practice(id),
    revisit: id => scoped('beatroom/revisit/'+id,practice(id)+'/owner',false),
    monitor: id => 'beatroom/drill-monitor/'+id+(storage ? '/'+storage : ''),
    lastSong, played, remember,
    stems: 'local-drum-practice/stem-style',
  });
})();
