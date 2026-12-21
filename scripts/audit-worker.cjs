'use strict';
const [dir,id,home]=process.argv.slice(2);
if(process.argv.length!==5 || !dir || !home || !/^[0-9a-f-]{36}$/.test(id))
  throw Error('仅供后台任务使用。');
require('./jobs.cjs').worker(dir,id,home,require('./beatroom.cjs').run)
  .catch(()=>{ process.exitCode=1; });
