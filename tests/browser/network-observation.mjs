import { isIP } from 'node:net';

/** 一次完整的进程表快照，按父子关系递归。只保留进程号和类型。 */
export function browserTree(text,root) {
  const entries=new Map(), children=new Map();
  for(const line of text.split('\n')) {
    const found=/^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if(!found)continue;
    const [,pid,parent,command]=found;
    const kind=command.match(/--utility-sub-type=(\S+)/)?.[1]??command.match(/--type=(\S+)/)?.[1]??'browser';
    entries.set(pid,{pid:parseInt(pid,10),kind});
    if(!children.has(parent))children.set(parent,[]);
    children.get(parent).push(pid);
  }
  const ids=new Set([String(root)]), result=[];
  for(const id of ids) {
    if(!entries.has(id))continue;
    result.push(entries.get(id));
    for(const child of children.get(id)??[])ids.add(child);
  }
  return result;
}

/** lsof 的 -F 字段格式。找不到连接会返回 1，工具错误及不可解析的输出不能按空结果处理。 */
export function inspectSockets(stdout,code,stderr) {
  if(stderr.trim() || (code!==0 && !(code===1 && !stdout.trim())))throw new Error(`系统连接采样失败（${code}）`);
  const connections=[];
  let pid, protocol;
  for(const line of stdout.split('\n')) {
    if(!line) continue;
    if(/^p\d+$/.test(line)){pid=parseInt(line.slice(1),10);protocol=undefined;}
    else if(line.startsWith('f'))protocol=undefined;
    else if(line.startsWith('P'))protocol=line.slice(1);
    else if(line.startsWith('n') && line.includes('->')) {
      if(!pid || !protocol)throw new Error('系统连接记录缺少进程号或协议');
      const remote=line.split('->')[1].split(' ')[0];
      if(!remote)throw new Error('系统连接记录缺少目标');
      connections.push({pid,protocol,remote});
    }
  }
  if(code===0 && !pid)throw new Error('无法识别系统连接记录');
  return connections;
}

/** mDNS 别名本身不泄露原地址。在 WebRTC 公开的主、关联地址中分别检查本机地址。 */
export function checkCandidates(candidates,local) {
  if(!Array.isArray(candidates))return null;
  for(const candidate of candidates) {
    if(typeof candidate?.address!=='string' || !candidate.address)return null;
    for(const raw of [candidate.address,candidate.relatedAddress].filter(Boolean)) {
      const ip=raw.split('%')[0].replace(/^::ffff:/i,'');
      if(local.has(ip) || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\./.test(ip) ||
        (isIP(ip)===6 && /^(?:f[cd]|fe[89ab])/i.test(ip)))return false;
    }
  }
  return true;
}

export function gpuResult(info) {
  if(!info || !['architecture','device','description'].every(k=>typeof info[k]==='string'))return null;
  return !info.architecture && !info.device && !info.description;
}
