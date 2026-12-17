'use strict';

// This namespace also works with existing browser profiles. Keep the old
// stand-alone legacy export page self-contained for older installations.
const ProgressKeys = Object.freeze({
  song(id, claim = true) {
    const key = 'local-drum-practice/v1/' + id;
    const storage = globalThis.BeatroomAPI?.storage;
    if (!storage || !id) return key;
    // First library keeps the legacy record in place. Later libraries at
    // this origin get private records, including after an A → B → A switch.
    const owner = key + '/owner';
    try {
      if (!localStorage.getItem(owner)) {
        if (!claim) return key;
        localStorage.setItem(owner, storage);
      }
      if (localStorage.getItem(owner) === storage) return key;
    } catch { /* Never overwrite an unidentifiable legacy record. */ }
    return key + '/' + storage;
  },
  stems: 'local-drum-practice/stem-style',
});
