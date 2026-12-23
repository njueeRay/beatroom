'use strict';

// Preserve schema 1 ordering. flags describes only the default form.
function command(name, flags, optional = [], effects = [], alternative) {
  const forms = [{required:flags.filter(key => !optional.includes(key)), optional}];
  if (alternative) forms.push({required:alternative, optional:[]});
  const writesScore = effects.includes('revise-score');
  return {name, flags, forms, effects, writesScore, requiresConfirmation:writesScore,
    desktopRequest:effects.includes('desktop-request')};
}

const commands = [
  command('learn-demo', ['home','out'], [], ['create-library', 'create-output']),
  command('hits-pack', ['home','song','bar','count','out'], [], ['create-output']),
  command('hits-check', ['home','song','file','out'], [], ['create-output']),
  command('hits-apply', ['home','song','file','approved'], [], ['revise-score']),
  command('sections', ['home','song','file','part'], ['part']),
  command('evidence', ['home','song']),
  command('coach', ['home','song','file','part','out','focus','speed','mix','reference','beats'], ['part', 'focus', 'speed', 'mix', 'reference', 'beats'], ['create-output', 'may-launch-worker']),
  command('mix-review', ['home','song','out','reference','beats'], ['reference', 'beats'], ['create-output', 'launch-worker']),
  command('desktop-state', ['home']),
  command('job-start', ['home','file','out'], [], ['create-output', 'launch-worker', 'may-play-back']),
  command('job-status', ['home','out']),
  command('job-cancel', ['home','out'], [], ['update-job']),
  command('job-resume', ['home','out'], [], ['update-job', 'launch-worker', 'may-play-back']),
  command('history', ['home','song','version'], ['version']),
  command('restore-edits', ['home','song','version','confirm'], [], ['revise-score']),
  command('diagnose', ['home','song']),
  command('practice-plan', ['home','song']),
  command('align-score', ['home','song','file','part'], ['part']),
  command('batch-audit', ['home','file','out'], [], ['create-output', 'may-play-back']),
  command('match-scores', ['home','song','file']),
  command('exercise', ['home','song','start','count','mode','out'], ['start'], ['create-output']),
  command('lrc-export', ['home','song','out'], [], ['create-output']),
  command('lyrics-pack', ['home','song','out'], [], ['create-output']),
  command('lyrics-check', ['home','song','file']),
  command('lyrics-apply', ['home','song','file','approved'], [], ['revise-score']),
  command('playback', ['home','song','out','from','until','interval'], [], ['create-output', 'may-play-back']),
  command('doctor', ['home']),
  command('list', ['home']),
  command('status', ['home','request'], ['request']),
  command('cancel', ['home','job'], [], ['desktop-request']),
  command('retry', ['home','job','audio'], [], ['desktop-request']),
  command('inspect', ['home','song']),
  command('audit', ['home','song']),
  command('compare', ['home','song','score','part','start'], ['part', 'start']),
  command('propose', ['home','song','score','part','start','out'], ['part', 'start'], ['create-output']),
  command('open', ['review','home'], ['home'], ['desktop-request'], ['home','song','bar']),
  command('import', ['audio','home'], ['home'], ['desktop-request']),
];
const registry = new Map(commands.map(spec => [spec.name,spec]));

function capabilities() {
  return {schema:1, commands:structuredClone(commands)};
}

function help(name) {
  if (name !== undefined) return structuredClone(registry.get(name));
  // These summary fields are kept for older clients. forms is authoritative.
  return {
    discovery:'capabilities',
    commands:Object.fromEntries(commands.map(spec => [spec.name,[...spec.flags]])),
    openAlternative:[...registry.get('open').forms[1].required],
    optional:['part','start','request'],
    defaultHome:['import','open --review'],
  };
}

function options(command, args) {
  const spec = registry.get(command);
  if (!spec) throw new Error('请用 --help 查看可用命令。');
  // For open, --review selects the default form even if --home is supplied.
  const [primary, alternative] = spec.forms;
  const form = alternative && !primary.required.some(key => args.includes('--'+key))
    ? alternative : primary;
  const allowed = [...form.required,...form.optional];
  const result = Object.create(null);
  for (let i=0; i<args.length; i+=2) {
    const key = args[i].slice(2), value = args[i+1];
    if (!args[i].startsWith('--') || !allowed.includes(key) || key in result ||
        !value || value.startsWith('--')) throw new Error('参数错误、重复或缺少值。');
    if (['part','start','bar'].includes(key)) {
      if (!/^\d{1,6}$/.test(value)) throw new Error('轨道和小节号须为非负整数。');
      result[key] = Number(value);
    } else result[key] = value;
  }
  for (const key of form.required) if (!(key in result)) throw new Error('缺少 --'+key);
  return result;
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

module.exports={capabilities,help,options,errorPayload};
