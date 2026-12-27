// 只使用本机样例目录和假账号。暂停测试页的状态推送，按指定顺序交付快照，不读取系统剪贴板。
const installFixtures = () => {
  const send = WebSocket.prototype.send;
  const frame = reply => {
    const data = reply instanceof Uint8Array ? reply : new TextEncoder().encode(JSON.stringify(reply));
    const bytes = new Uint8Array(data.length+4); new DataView(bytes.buffer).setUint32(0,data.length); bytes.set(data,4);
    return bytes.buffer;
  };
  const writes = window.writes = [];
  Object.defineProperty(navigator,'clipboard',{ value:{writeText:async value=>writes.push(value)} });
  window.requests = [];
  WebSocket.prototype.send = function(bytes) {
    if (!this.url.endsWith('/islet-bridge')) return send.call(this,bytes);
    const req = JSON.parse(new TextDecoder().decode(bytes.subarray(4)));
    window.requests.push(req);
    const deliver = data => this.onmessage(new MessageEvent('message',{data:frame(data)}));
    if (req.op==='watch') {
      const receive = this.onmessage;
      let pending = new Uint8Array(0);
      this.onmessage = event => {
        if (window.push) return;
        const part = new Uint8Array(event.data), combined = new Uint8Array(pending.length+part.length);
        combined.set(pending);combined.set(part,pending.length);pending=combined;
        if (pending.length<4) return;
        const n = new DataView(pending.buffer).getUint32(0);
        if (pending.length<4+n) return;
        const reply=JSON.parse(new TextDecoder().decode(pending.slice(4,4+n)));
        pending=pending.slice(n+4);
        // 用完整的样例结果作为起点，之后可以模拟不完整结果和失败。
        reply.state.checked=['network','device','osVersion','gitUser','locale','identity','shared','commands'].map(item=>({item,outcome:item==='gitUser'?'off':'pass'}));
        reply.state.checkedAt=Date.now();reply.state.checkError=false;
        window.initial=structuredClone(reply.state);
        window.push=change=>{
          Object.assign(reply.state, change);
          receive(new MessageEvent('message',{data:frame(reply)}));
        };
        window.push({});
      };
      return send.call(this,bytes);
    }
    if(req.op==='check') return queueMicrotask(()=>deliver({type:'failed',reason:'check'}));
    if(req.op==='claudeVersions' && window.versionError) return queueMicrotask(()=>deliver({type:'failed',reason:'offline'}));
    if(req.op==='claudeVersions' && window.versions) return queueMicrotask(()=>deliver({type:'claudeVersions',versions:window.versions}));
    if(req.op==='testProxy') return queueMicrotask(()=>deliver({type:'proxyTested',usable:true}));
    if (req.op==='installClaude') return queueMicrotask(()=>deliver({type:'failed',reason:'download'}));
    if (req.op==='openChat') return queueMicrotask(()=>deliver({type:'done'}));
    if (req.op==='attach') {window.screenEvent = deliver;return;}
    if (req.type==='type' || req.type==='resize') return;
    if (req.op==='take') {window.answerTake = deliver;return;}
    return send.call(this,bytes);
  };
};
await page.cdp('Page.addScriptToEvaluateOnNewDocument',{source:`(${installFixtures})()`});
const route = path => page.evaluate(path=>{history.pushState(null,'','/'+path);window.dispatchEvent(new Event('popstate'));},path);
const push = data => page.evaluate(data=>window.push(data),data);
const start = async () => {await visit('newtab');await see('继续 Claude 会话');await page.snapshot();};
const mode = () => page.evaluate(()=>document.querySelector('select[aria-label="权限"]')?.value);
const defaults = async permissionMode=>page.evaluate(permissionMode=>window.push({config:{...window.initial.config,permissionMode}}),permissionMode);
const packet = (value) => page.evaluate(value=>window.screenEvent(value),value);
const output = text => page.evaluate(async text=>{
  const content = new TextEncoder().encode('\0'+text);
  window.screenEvent(content);
  await new Promise(done=>window.isletTerminal.write('',done));
},text);
await runAll({
  '无完整八项或本次检查失败时清除旧通过，浏览器入口仍可返回': async()=>{
    await start(); await route('settings/isolation');await see('检查通过');await page.snapshot();
    await click('button','查看检查');await click('.nfc-v2-sheet button','重新检查');await see('检查未完成');await see('无法确认');await gone('检查通过 ·');
    await push({checked:[],checkedAt:0,checkError:true});await see('检查没有完成');
    await page.evaluate(()=>window.push({checked:window.initial.checked.slice(1),checkedAt:Date.now()+1000,checkError:false}));
    await see('检查未完成');await gone('检查通过 ·');
    await route('newtab/claude');await see('检查没有完成');await gone('开始会话');
    await click('button','网页');await see('GitHub');
    await page.evaluate(()=>window.push({checked:window.initial.checked,checkedAt:Date.now()+2000,checkError:false}));
    await click('button','Claude');await see('最近的会话');
  },
  '旧网页首次切换使用最新默认权限，写作期间只跟随收紧，手选独立且完全访问需确认': async()=>{
    await start();await defaults('bypassPermissions');await defaults('default');await click('button','Claude');await see('最近的会话');
    must(await mode()==='default','带入了旧的完全访问');
    await defaults('acceptEdits');await page.fill('textarea','保留安全权限');must(await mode()==='default','静默提升已有草稿权限');
    await click('button','网页');await see('GitHub');await defaults('plan');await defaults('bypassPermissions');
    await click('button','Claude');await until(async()=>await mode()==='plan','网页模式仍跟随收紧，不能静默提升');
    await choose('权限','acceptEdits');await defaults('default');must(await mode()==='acceptEdits','手选权限被覆盖');
    await choose('权限','bypassPermissions');await see('允许本次会话完全访问？');await click('.islet-dialog button','取消');await gone('允许本次会话完全访问？');
    must(await mode()==='acceptEdits','取消后权限被提升');
  },
  '登录前版本检查失败后可重试，检查通过前不触发登录': async()=>{
    await start();await page.evaluate(()=>{window.versionError=true;});
    await push({signedIn:false,authState:'signedOut'});await click('button','Claude');await see('重试检查 Claude Code');
    await page.evaluate(()=>{window.versionError=false;window.versions={current:'1.0.0',previous:null};});
    await click('button','重试检查 Claude Code');await page.waitForSelector('button:enabled:has-text("登录")');
    must(await page.evaluate(()=>!window.requests.some(req=>req.op==='signIn')),'检查失败自行发起登录');
  },
  '其他页面重测代理后不再显示上次成功': async()=>{
    await start();await route('settings/network');await see('测试连接');
    await click('button','测试连接');await see('已连接');
    const at=Date.now()+1000;
    await push({proxyUsable:true,proxyTestedAt:at});await see('上次测试');
    await push({proxyUsable:false,proxyTestedAt:at+1000});await see('代理测试失败');await gone('已连接');
  },
  '已登记的本地会话只附着，终端在连接前退出也不自动重开': async()=>{
    await start();const item={session:'active-local',chat:CHATS.page,place:{kind:'islet'},cwd:at('MyProject/my-blog'),started:Date.now()};
    await push({sessions:[item],online:false});await route('claude/'+CHATS.page);await page.waitForFunction(()=>!!window.screenEvent);
    await packet({type:'failed',reason:'chat'});await see('会话已结束');
    await push({sessions:[],online:true});await gone('Claude 暂时连不上');
    must(await page.evaluate(()=>!window.requests.some(req=>req.op==='openChat')),'自动启动了已结束的终端');
  },
  '过期和未核实的历史账号不能开始会话，缺失程序引导安装，损坏时支持同版本修复': async()=>{
    await start();await page.evaluate(()=>{window.versions={current:null,previous:null};});
    await push({signedIn:false,authState:'expired'});await click('button','Claude');await see('授权已失效');await see('安装 Claude Code');await gone('开始会话');
    await page.evaluate(()=>{window.versions={current:'1.0.0',previous:null,broken:true};window.dispatchEvent(new Event('focus'));});
    await push({signedIn:false,authState:'unverified'});await see('已保存，授权未确认');await see('修复 Claude Code');
    await route('settings/update');await see('安装损坏');await click('button','重新安装');await see('没有下载成功');
    must(await page.evaluate(()=>window.requests.some(r=>r.op==='installClaude'&&r.version==='1.0.0')&&!window.requests.some(r=>r.op==='latestClaude')),'损坏时未重装当前版本');
  },
  '交接前核对状态，握手失败时保留原端，接入实时画面前不报成功': async()=>{
    await start();const item={session:'sample-terminal',chat:CHATS.page,place:{kind:'terminal'},cwd:at('MyProject/my-blog'),started:Date.now()};
    await push({sessions:[item],online:true,proxyUsable:false,proxyTestedAt:Date.now()});await route('claude/'+CHATS.page);
    await see('权限未知');await see('代理测试失败');must(await disabled('在这里接着用'),'握手失败可以接回');
    await push({proxyUsable:true,signedIn:false,authState:'unverified'});await see('请先确认登录和隔离状态');must(await disabled('在这里接着用'),'授权未确认可以接回');
    await push({signedIn:true,authState:'signedIn',checkError:true,checked:[],checkedAt:0});must(await disabled('在这里接着用'),'隔离异常可以接回');
    await page.evaluate(()=>window.push({checked:window.initial.checked,checkedAt:Date.now()+1000,checkError:false}));
    await click('button','在这里接着用');await page.waitForFunction(()=>!!window.answerTake);
    await push({sessions:[]});await page.evaluate(()=>window.answerTake({type:'done'}));
    await push({sessions:[{...item,session:'new-local',place:{kind:'islet'},activity:'done',mode:'default'}]});
    await page.waitForFunction(()=>!!window.screenEvent);
    must(await page.evaluate(()=>!window.requests.some(r=>r.op==='openChat')&&window.requests.filter(r=>r.op==='take'&&r.session==='sample-terminal').length===1),'交接重复启动或未指定会话');
    await gone('已接回，终端里的已退出');await packet({type:'reset',cols:80,rows:22});await packet({type:'live'});await see('已接回，终端里的已退出');
  },
  '历史回放不写剪贴板，不提交 Shift+Enter 或粘贴，实时写入和无效编码处理独立': async()=>{
    await start();await route('claude/'+CHATS.page);await page.waitForFunction(()=>!!window.screenEvent);await packet({type:'reset',cols:80,rows:22});
    const osc=text=>'\x1b]52;c;'+text+'\x07';
    await output(osc('aGlzdG9yeQ=='));
    await page.evaluate(()=>{const term=document.querySelector('.xterm-helper-textarea');
      term.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true,cancelable:true}));
      const data=new DataTransfer();data.items.add(new File(['test'],'fixture.png',{type:'image/png'}));
      term.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    must(await page.evaluate(()=>!window.writes.length&&!window.requests.some(r=>r.type==='type')),'回放出现副作用');
    await packet({type:'live'});await output(osc('!!!!')+osc('bGl2ZQ=='));
    must(await page.evaluate(()=>window.writes.join()==='live'),'实时复制异常');
    await packet({type:'reset',cols:80,rows:22});await output(osc('cmVwbGF5'));
    must(await page.evaluate(()=>window.writes.join()==='live'),'重新补发覆盖剪贴板');
  },
});
