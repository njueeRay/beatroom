// Compile the shared, authored exercise catalogue into data, without a web runtime.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.resolve(__dirname, '../../web/drill-library.js'), 'utf8');
const data = vm.runInNewContext(source + `
({groups: DRILL_GROUPS, parts: DRILL_PARTS, exercises: DRILL_LIBRARY.map(x => {
 const steps=x.subdivisions*(x.beats || 4)*x.bars;
 return {...x, cells:Array.from({length:steps},(_,n)=>({
    count:drillCount(x,n),hits:drillActions(x,n)
 }))};
})})`, {}, {timeout:2000});
const out=path.join(__dirname,'assets');
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'drills.json'),JSON.stringify(data));
console.log(data.exercises.length, 'drills');
