'use strict';

// open supports two mutually exclusive argument shapes. These forms also
// drive validation so clients can use the same contract as the parser.
function formsFor(name,flags) {
  if(name==='open') return [
    {required:['review'],optional:['home']},
    {required:['home','song','bar'],optional:[]},
  ];
  const optional=flags.filter(key=>['part','start','request'].includes(key) ||
    name==='import' && key==='home' ||
    name==='history' && key==='version' ||
    name==='mix-review' && ['reference','beats'].includes(key) ||
    name==='coach' && ['speed','focus','mix','reference','beats'].includes(key));
  return [{required:flags.filter(key=>!optional.includes(key)),optional}];
}

function capabilities(commands) {
  return {schema:1,commands:[...commands].map(([name,flags])=>{
    const forms=formsFor(name,flags);
    const effects=[];
    const writesScore=['restore-edits','hits-apply','lyrics-apply'].includes(name);
    const desktopRequest=['open','import','retry','cancel'].includes(name);
    if(writesScore) effects.push('revise-score');
    if(desktopRequest) effects.push('desktop-request');
    if(name==='learn-demo') effects.push('create-library');
    if(flags.includes('out') && !['job-status','job-resume','job-cancel'].includes(name))
      effects.push('create-output');
    if(['job-cancel','job-resume'].includes(name)) effects.push('update-job');
    if(['job-start','job-resume','mix-review'].includes(name)) effects.push('launch-worker');
    if(name==='coach') effects.push('may-launch-worker');
    if(['playback','batch-audit','job-start','job-resume'].includes(name)) effects.push('may-play-back');
    return {name,flags,forms,effects,writesScore,requiresConfirmation:writesScore,desktopRequest};
  })};
}

// Keep code for callers that already handle filesystem errors. Never expose
// filenames from native errors or fragments of a malformed JSON document.
function errorPayload(error) {
  const code=error.code;
  const invalid=error instanceof SyntaxError;
  const message=invalid?'输入 JSON 无效。':error.syscall?'文件操作失败，请检查路径、权限或目标是否已存在。':error.message;
  function result(category,recovery) {
    return {error:message,code,category,recovery};
  }
  if(invalid) return result('invalid-json','检查文件编码和 JSON 格式，修正后再执行。');
  if(code==='EEXIST') return result('already-exists','保留已有文件，选择未使用的输出路径。learn-demo 的两个目录都须新建。');
  if(code==='ENOENT') return result('not-found','核对输入文件、曲库和输出父目录。首次练习可用 learn-demo。');
  if(['EACCES','EPERM','EROFS'].includes(code))
    return result('access-denied','检查文件权限和占用，使用可写的本机目录。');
  if(code==='ENOSPC') return result('storage-full','检查可用空间，保留已有数据，另选存储位置。');
  if(code==='EBUSY'||code==='EADDRINUSE'||/已启动|正在启动/.test(message))
    return result('busy','查询 job-status 或 status 确认任务进度，避免重复启动。');
  if(error.syscall) return result('io','核对文件路径及权限，检查是否已产生部分输出。');
  if(/谱面基线不同|已变化|已变更|已更新|与预览不符/.test(message))
    return result('conflict','重新读取最新状态和版本，重新生成预览并取得确认，勿重放旧请求。');
  if(/缺少 --|参数错误|--help|轨道和小节号/.test(message))
    return result('invalid-arguments','运行 capabilities，选择一个 forms 组合并补齐必需参数。');
  return result('operation-failed','核对原始错误和当前状态，确认无重复写入后再处理。');
}

module.exports={capabilities,formsFor,errorPayload};
