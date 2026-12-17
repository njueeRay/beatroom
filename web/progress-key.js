'use strict';

// This namespace also works with existing browser profiles. Keep the old
// stand-alone legacy export page self-contained for older installations.
const ProgressKeys = Object.freeze({
  song: id => 'local-drum-practice/v1/' + id,
  stems: 'local-drum-practice/stem-style',
});
