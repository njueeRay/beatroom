'use strict';

// Shared, offline navigation. All SVG paths are local; only fixed labels enter the template.
(() => {
  const paths = {
    slice:'M8 3H4v18h4m8 0h4V3h-4M9 10v4m3-8v12m3-9v6',
    memory:'M2 5q5-2 10 1 5-3 10-1v14q-5-2-10 1-5-3-10-1ZM12 6v14M5 10v4m4-5v6m6-3h4',
    rise:'M3 19h18M4 14l6-6 4 4 7-8m-6 0h6v6',
    score: 'M9 17V5l12-2v12M9 9l12-2 M9 17a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0 M21 15a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0',
    library: 'M3 5v15M8 4v16M13 8v12M16 4l5 15',
    drills: 'M3 10v8c1 4 17 4 18 0v-8M3 10c0-4 18-4 18 0s-18 4-18 0M5 2l6 7m8-7-5 7M7 14v5m10-5v5',
    plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18',
    save: 'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z',
    edit:'M3 21l4.6-1L21 6.6 17.4 3 4 16.4 3 21ZM14.5 6l3.6 3.6',
    export:'M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4M12 3v12m-5-5 5 5 5-5',
    prev:'M5 5v14M19 5 9 12l10 7z', next:'M19 5v14M5 5l10 7-10 7z',
    play:'M6.9 4.7a1 1 0 0 1 1.5-.86L20.2 11a1.2 1.2 0 0 1 0 2L8.4 20.16a1 1 0 0 1-1.5-.86Z',
    pause:'M6 5h3.2v14H6zm8.8 0H18v14h-3.2z',
    loop:'M4 12V9a4 4 0 0 1 4-4h11l-3-3m3 3-3 3m4 4v3a4 4 0 0 1-4 4H5l3 3m-3-3 3-3',
    headphones:'M3 16v-4a9 9 0 1 1 18 0v4M3 15q0-2 2-2h2v7H5q-2 0-2-2zm18 0q0-2-2-2h-2v7h2q2 0 2-2z',
    speed:'M4 19a10 10 0 1 1 16 0H4ZM12 15l4-6M12 15h.1',
    arrow:'M4 12h16m-6-6 6 6-6 6', down:'M6 9l6 6 6-6', up:'M6 15l6-6 6 6',
    sliders:'M3 7h3m4 0h11M3 17h10m4 0h4M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m7 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    focus:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5', shrink:'M8 4v5H3m18 0h-5V4M3 15h5v5m8 0v-5h5',
    lyrics:'M4 5h16M4 10h12M4 15h16M4 20h8', search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    timer:'M12 8v5l3 2M9 2h6m-3 0v3m7 2 1.5-1.5M20 13a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    start:'M4 5v14M9 12h12M14 7l-5 5 5 5',
    pin:'M12 2v4m0 12v4m10-10h-4M6 12H2M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M13 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
    more:'M5 12h.1M12 12h.1M19 12h.1',
    check:'M5 12l4 4L19 6', help:'M9 9a3 3 0 1 1 4 3q-1 .6-1 2m0 3h.1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
    drumstick:'M5 2l13 14m0 0c4 3 3 6 0 4l-2-2 2-2ZM19 2 6 16m0 0c-4 3-3 6 0 4l2-2-2-2Z',
  };
  const icon = name => `<svg aria-hidden="true" class="ui-icon" width="18" height="18" viewBox="0 0 24 24" fill="${['play','pause','next','prev'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="${name==='more'?4:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name] || ''}"/></svg>`;
  const nav = document.getElementById('studio-nav');
  const page = nav.dataset.page;
  const query = new URLSearchParams(location.search);
  const song = BeatroomAPI.belongsHere(query) &&
    (query.get('song') || (page !== 'song' && ProgressKeys.lastSong()));
  const suffix = song && /^[a-f0-9]{64}$/.test(song) ? BeatroomAPI.link('?song='+song) : '';
  const main = document.querySelector('main');
  if (main) {
    if (!main.id) main.id = 'content';
    main.tabIndex = -1;
    const skip = document.createElement('a');
    skip.href = '#' + main.id;
    skip.className = 'skip-score';
    skip.textContent = '跳到主要内容';
    skip.addEventListener('click', event => {
      event.preventDefault();
      main.focus();
    });
    nav.before(skip);
  }
  const link = (key, id, href, logo, text) => `<a id="${id}" href="${href}" ${(key===page || (key==='song' && page==='home' && !suffix))?'aria-current="page"':''}>${icon(logo)}${text}</a>`;
  const mark = '<img width="34" height="34" src="/mark.svg" alt="">';
  nav.innerHTML = `<div class="shell room-bar">
    <a class="room-brand" href="/?home=1" aria-label="Beatroom 首页">${mark}<span>Beatroom</span></a>
    <nav aria-label="练习模式">
      ${link('song','drill-song-link',suffix ? '/'+suffix : '/?home=1','score',
        suffix ? (page==='drills' ? '回到原曲' : '歌曲跟练') : '首页')}
      ${link('drills','drills-link','/drills.html'+suffix,'drills','基本功')}
      ${link('library','library-link','/library.html',page==='song'?'arrow':'library',page==='song'?'曲库':'我的曲库')}
    </nav>
    <a id="nav-import" href="${page==='library'?'#import-file':'/library.html#import'}" aria-label="导入歌曲">${icon('plus')}<span>导入歌曲</span></a>
  </div>`;
  document.querySelectorAll('[data-icon]').forEach(node => node.insertAdjacentHTML('afterbegin',icon(node.dataset.icon)));
  const favicon = document.querySelector('link[rel=icon]') || document.head.appendChild(document.createElement('link'));
  favicon.rel = 'icon';
  favicon.href = '/mark.svg';
})();
