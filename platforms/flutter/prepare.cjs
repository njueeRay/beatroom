// Compile the shared, authored exercise catalogue into data, without a web runtime.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/drill-library.cjs'), 'utf8');
const data = vm.runInNewContext(source + `
({groups: DRILL_GROUPS, parts: DRILL_PARTS, focus:DRILL_FOCUS.map(x=>x.slice(0,3)), exercises: DRILL_LIBRARY.map(x => {
 const steps=x.subdivisions*(x.beats || 4)*x.bars;
 return {...x, focus:DRILL_FOCUS.filter(f=>f[3](x)).map(f=>f[0]), cells:Array.from({length:steps},(_,n)=>({
    count:drillCount(x,n),hits:drillActions(x,n)
 }))};
})})`, {}, {timeout:2000});
const out=path.join(__dirname,'assets');
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'drills.json'),JSON.stringify(data));
console.log(data.exercises.length, 'drills');
