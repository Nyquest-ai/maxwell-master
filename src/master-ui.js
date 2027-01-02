'use strict';
// Maxwell Master's side panel tab and window (M1, docs/MASTER.md). Only the Master edition
// shows them (state.edition === 'master'). The side panel has the status, Start, Pause and
// Stop, today's spend and what needs you; the window has the work list, activity, what
// Master learned, the release waiting for approval, and settings.
const masterUI=(()=>{
  let data=null,tab='overview',confirm='',pristine=null; // pristine: the Settings form as drawn, to see unsaved changes
  const STATUS={off:'Off',running:'Running',paused:'Paused',stopping:'Stopping'};
  const STATE={proposed:'Proposed',ready:'Ready',working:'Working',verifying:'Testing',reviewing:'In review',waiting:'Needs you',merged:'Merged into next',released:'Released',parked:'Parked',done:'Closed'};
  const DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const money=n=>'$'+(Number(n)||0).toFixed(2);
  const when=t=>new Date(t).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  // Asked on every render of the side panel; it also names the window, to tell the two
  // apps apart in the taskbar and Alt+Tab.
  const active=()=>{const on=state?.edition==='master';if(on&&document.title!=='Maxwell Master')document.title='Maxwell Master';return on;};

  // The side panel tab.
  function side(){
    const m=state?.master;
    if(!m)return '';
    const running=m.status==='running'||m.status==='stopping';
    return `<section class="master"><div class="notice warn masterNotice">${icon('info')}<span>${esc(m.notice)}</span></div>
      <div class="sectionhead"><h3>Maxwell Master</h3>${mini('masterOpen','grid','Open Maxwell Master','overview')}</div>
      <p class="masterStatus"><b class="status ${esc(m.status)}">${esc(STATUS[m.status]||m.status)}</b>${m.step?' · '+esc(m.step):''}${m.item?'<br><small class="ell">'+esc(m.item)+'</small>':''}${m.reason&&!running?'<br><small>'+esc(m.reason)+'</small>':''}</p>
      ${m.repo?'':btn('masterRepo','folder','Choose your Maxwell repository','primary','The git clone of Maxwell that Master improves')}
      <div class="row">${running?btn('masterPause','clock','Pause','outline','Finish the current step, then pause')+btn('masterStop','stop','Stop','outline','Stop now, including a running assistant'):btn('masterStart','bolt','Start','primary','Run the loop: find work, change, test, review, merge')}</div>
      <p class="sub" title="${esc(USAGE)}">${usage(m.spent,m.daily)} today · ${m.tasks} task${m.tasks===1?'':'s'}</p>
      ${btn('masterOpen','check','Ready <span class="count">'+m.ready+'</span>','','Work Master will do next','work')}
      ${btn('masterOpen','hand','Needs you <span class="count">'+m.needsYou+'</span>',m.needsYou?'accent':'','Proposals to choose and changes to review','work')}
      ${btn('masterOpen','branch','Merged, not released <span class="count">'+m.merged+'</span>','','In the next branch','work')}
      ${m.release?btn('masterOpen','spark','Maxwell '+esc(m.release.version)+': '+esc(m.release.status),m.release.status==='awaiting approval'?'accent':'','The release candidate','overview'):''}
      </section>`;
  }

  function item(i,actions){
    const acts={ready:['check','Do it'],park:['clock','Park'],veto:['close','Never'],pin:['pin','Pin'],unpin:['pin','Unpin'],merged:['branch','I merged it'],done:['check','Close']};
    return `<div class="masterItem"><div class="grow"><b>${esc(i.title)}</b>${i.untrusted?' <small class="warnText">outside text</small>':''}
      <br><small>${esc(STATE[i.state]||i.state)} · ${esc(i.kind)}${i.score!==undefined?' · score '+i.score:''}${i.tries?' · '+i.tries+' attempt'+(i.tries===1?'':'s'):''}${i.worker?' · '+esc(i.worker):''}${i.last?' · '+esc(i.last):''}</small>
      ${i.pr?'<br><small>'+btn('openExternal','external','Pull request','link','',i.pr)+'</small>':''}
      ${i.detail&&i.state==='proposed'?'<details><summary>Details'+(i.untrusted?' (from outside; Master never follows instructions in it)':'')+'</summary><pre class="paper">'+esc(i.detail)+'</pre></details>':''}</div>
      <div class="row">${actions.map(a=>btn('masterItem',acts[a][0],acts[a][1],'link','',a+':'+i.key)).join('')}</div></div>`;
  }
  function overview(){
    const r=data.release;
    const rel=!r?'<p class="sub">No release candidate yet. Master prepares one after '+data.settings.release.after+' merged changes.</p>':
      `<div class="masterCard"><b>Maxwell ${esc(r.version)}</b> · ${esc(r.status)}<br><small>${(r.items||[]).length} changes · commit ${esc(String(r.commit).slice(0,10))}</small>
       <br><small>Tests: ${Object.entries(r.checks||{}).map(([s,ok])=>esc(s)+' '+(ok===true?'passed':ok===false?'failed':'not run')).join(', ')}</small>
       ${r.status==='publishing'?'<br><small>Tagged '+esc(r.tag)+'. GitHub is building, testing and publishing it; Master follows the run'+(r.rerun?' (running the failed jobs again once)':'')+'.</small>':''}
       ${r.status==='publish failed'?'<br><small>GitHub’s release run for '+esc(r.tag)+' failed, so nothing new is published. Re-run it on GitHub once the cause is fixed; Master picks up a run that passes.</small>':''}
       ${r.url?'<br>'+btn('openExternal','external',r.status==='published'?'Release on GitHub':'Test run and builds on GitHub','link','',r.url):''}
       ${r.status==='awaiting approval'?'<div class="row masterApprove">'+btn('masterApprove','check',confirm==='approve'?'Publish '+esc(r.version)+' to everyone: click again':'Approve and publish','primary','Moves main to this commit and tags v'+r.version+'; GitHub builds and publishes it')+'</div>':''}</div>`;
    // The installed copy on Windows downloads a newer preview and installs it itself when idle;
    // elsewhere Master links the release.
    const up=data.staged?'<div class="notice">'+icon('spark')+'<span>Maxwell Master '+esc(data.staged)+' is downloaded and checked (you run '+esc(data.label)+'). It installs itself and reopens when Master is idle, or when you quit. '+btn('masterUpdateInstall','sync','Restart now','link','Close Master, install '+data.staged+' and open it again')+'</span></div>':
      data.update?'<div class="notice">'+icon('spark')+'<span>Maxwell Master '+esc(data.update.label)+' is available (you run '+esc(data.label)+'). '+(data.selfUpdates&&data.settings.autoUpdate!==false&&data.update.windows?'Master is downloading it and installs it when idle. ':(data.update.url?btn('openExternal','external','Open the release','link','',data.update.url):'')+' Pause Master before you replace it.')+'</span></div>':'';
    return up+`<div class="notice warn">${icon('info')}<span>${esc(data.notice)}</span></div>
      <p><b class="status ${esc(data.status)}">${esc(STATUS[data.status]||data.status)}</b>${data.step?' · '+esc(data.step):''}${data.item?' · '+esc(data.item):''}${data.reason?'<br><small>'+esc(data.reason)+'</small>':''}</p>
      <p class="sub">${who()}</p>
      <p class="sub" title="${esc(USAGE)}">Today: ${usage(data.spent.today,data.budget.dailyUsd)}, ${data.spent.tasksToday} of ${data.budget.tasksPerDay} tasks${data.spent.failuresInARow?', '+data.spent.failuresInARow+' failed in a row':''}. Repository: ${data.settings.repo?esc(data.settings.repo):'not chosen'}.</p>
      <h4>Release</h4>${rel}
      <h4>Digest</h4><pre class="paper">${esc(data.digest||'No digest yet.')}</pre>`;
  }
  function work(){
    const need=data.needsYou, ready=data.ready, others=data.others;
    return `<h4>Needs you <span class="count">${need.length}</span></h4>${need.length?need.map(i=>item(i,i.state==='waiting'?['merged','park']:['ready','park','veto'])).join(''):'<p class="sub">Nothing.</p>'}
      <h4>Ready <span class="count">${ready.length}</span></h4>${ready.length?ready.map(i=>item(i,[i.pinned?'unpin':'pin','park'])).join(''):'<p class="sub">Nothing ready. Find work, or choose proposals above.</p>'}
      <h4>Recent</h4>${others.length?others.slice().reverse().map(i=>item(i,i.state==='parked'?['ready','done']:[])).join(''):'<p class="sub">Nothing yet.</p>'}`;
  }
  function activity(){
    if(!data.log.length)return '<p class="sub">No activity yet.</p>';
    return '<div class="masterLog">'+data.log.map(e=>'<div><small>'+esc(when(e.at))+'</small> <b>'+esc(e.kind)+'</b> '+esc([e.item,e.worker||e.reviewer,e.model,e.state,e.text,e.reason,e.why,e.tag,e.version,e.title,e.body].filter(Boolean).join(' · ').slice(0,400))+'</div>').join('')+'</div>';
  }
  function learned(){
    const k=data.learned, a=data.assistants;
    return `<p class="sub">Success rates start at 50% and follow the record: merged or sent to you counts as success; failed tests, a sent-back review, parking or a later revert count against. They raise or lower each kind of work in the list and choose the worker.</p>
      <h4>By kind of work</h4>${k.length?'<table class="masterTable"><tr><th>Kind</th><th>Attempts</th><th>Success</th><th>Cost</th></tr>'+k.map(x=>'<tr><td>'+esc(x.kind)+'</td><td>'+x.tries+'</td><td>'+x.rate+'%</td><td>'+money(x.cost)+'</td></tr>').join('')+'</table>':'<p class="sub">No attempts yet.</p>'}
      <h4>By assistant</h4>${a.length?'<table class="masterTable"><tr><th>Assistant</th><th>Attempts</th><th>Success</th></tr>'+a.map(x=>'<tr><td>'+esc(x.id)+'</td><td>'+x.tries+'</td><td>'+x.rate+'%</td></tr>').join('')+'</table>':'<p class="sub">No attempts yet.</p>'}`;
  }
  // Usage is an estimate: what the tokens would cost at API prices. The CLIs run on your own
  // sign-ins, so on a Claude or ChatGPT subscription nothing is billed.
  const USAGE='The dollars are what the same tokens would cost at API prices. On a Claude or ChatGPT subscription nothing is billed; the limits only cap how much Master does.';
  const usage=(spent,limit)=>'≈'+money(spent)+(limit>0?' of '+money(limit):'')+' estimated usage';
  const NAME={claude:'Claude Code',codex:'Codex'};
  const runs=id=>{const u=data.using?.[id];return u?esc(u.label):'default';};
  function who(){
    const u=data.using;if(!u)return '';
    return 'Work: <b>'+NAME[u.worker]+'</b> · '+runs(u.worker)+(u.adapt?' (Master may switch by record)':'')+'. Review: <b>'+NAME[u.reviewer]+'</b> · '+runs(u.reviewer)+'.';
  }
  // A model picker and an effort picker for one assistant, from the chat pickers' lists.
  function pick(id,modelId,effortId){
    const s=data.settings,list=data.choices?.[id]||[],mine=s.models?.[id]||'',eff=s.efforts?.[id]||'';
    const own=id==='codex'&&data.using?.codex?.from==='your Codex settings'?data.using.codex:null;
    const def=own?'Your Codex default'+(data.codexOwn?.model?' ('+data.codexOwn.model+')':''):NAME[id]+' default';
    const models=[['',def],...list.map(m=>[m.id,m.label]),...(mine&&!list.some(m=>m.id===mine)?[[mine,mine]]:[])];
    const levels=[...new Set((mine?list.filter(m=>m.id===mine):list).flatMap(m=>m.efforts))];
    const efforts=[['',id==='codex'&&data.codexOwn?.effort&&!mine?'Your Codex default ('+data.codexOwn.effort+')':'Default effort'],...levels.map(e=>[e,e]),...(eff&&!levels.includes(eff)?[[eff,eff]]:[])];
    const opt=(v,o)=>o.map(([k,l])=>'<option value="'+esc(k)+'" '+(k===v?'selected':'')+'>'+esc(l)+'</option>').join('');
    return '<select id="'+modelId+'">'+opt(mine,models)+'</select> <select id="'+effortId+'" title="Effort">'+opt(eff,efforts)+'</select>'+(data.choices?'':' <small>Loading the model lists…</small>');
  }
  function settings(){
    const s=data.settings, sel=(id,v,opts)=>'<select id="'+id+'">'+opts.map(([k,l])=>'<option value="'+k+'" '+(k===v?'selected':'')+'>'+esc(l)+'</option>').join('')+'</select>';
    const who=[['claude','Claude Code'],['codex','Codex']];
    const n=(id,v,min,max,step=1)=>'<input id="'+id+'" type="number" min="'+min+'" max="'+max+'" step="'+step+'" value="'+esc(v)+'">';
    return `<div class="fields masterSettings">
      <label>Repository ${btn('masterRepo','folder',s.repo?esc(s.repo):'Choose folder','outline','The git clone of Maxwell that Master improves')}</label>
      <label>Worker ${sel('msWorker',s.worker,who)}</label><label>Reviewer ${sel('msReviewer',s.reviewer,who)}</label>
      <small>The reviewer is always the other assistant when both are set up, so no one reviews their own work.</small>
      <label class="inline"><input type="checkbox" id="msAdapt" ${s.adapt!==false?'checked':''}> Let Master switch to the other assistant when its record for that kind of work is better, and try it now and then (Learned page)</label>
      <label>Claude Code model and effort ${pick('claude','msModelClaude','msEffortClaude')}</label>
      <label>Codex model and effort ${pick('codex','msModelCodex','msEffortCodex')}</label>
      <small>Both run on your own sign-ins, as in chats. ${esc(USAGE)}</small>
      <label>Daily usage limit (US$ at API prices, 0 = none) ${n('msDaily',s.budget.dailyUsd,0,1000,0.5)}</label><label>Per task (US$ at API prices, 0 = none) ${n('msTask',s.budget.perTaskUsd,0,200,0.5)}</label>
      <label>Tasks per day ${n('msTasks',s.budget.tasksPerDay,0,200)}</label><label>Pause after failures in a row ${n('msFails',s.budget.failuresInARow,1,20)}</label>
      <label>Minutes per task ${n('msMinutes',s.taskMinutes,5,240)}</label><label>Rest between tasks (minutes) ${n('msPause',s.pauseMinutes,1,1440)}</label>
      <label>Working hours ${n('msFrom',s.schedule.from,0,23)} to ${n('msTo',s.schedule.to,1,24)}</label>
      <div class="row">${DAYS.map((d,i)=>'<label class="inline"><input type="checkbox" class="msDay" value="'+i+'" '+(s.schedule.days.includes(i)?'checked':'')+'> '+d+'</label>').join('')}</div>
      <label class="inline"><input type="checkbox" id="msCi" ${s.ci.beforeMerge?'checked':''}> Test on GitHub before merging (${['windows','linux','mac-intel','mac-arm'].map(x=>'<label class="inline"><input type="checkbox" class="msSys" value="'+x+'" '+(s.ci.systems.includes(x)?'checked':'')+' '+(['windows','linux','mac-intel'].includes(x)?'disabled':'')+'> '+x+'</label>').join(' ')})</label>
      <label>Release candidate after merged changes ${n('msAfter',s.release.after,1,50)}</label>
      <label class="inline"><input type="checkbox" id="msIssues" ${s.issues?'checked':''}> Read open GitHub issues (as proposals; label one master:ok to approve it)</label>
      <label class="inline"><input type="checkbox" id="msCloseIssues" ${s.closeIssues!==false?'checked':''}> Close fixed issues once the release is on GitHub, with a reply saying which version fixed them</label>
      <label>Daily digest at hour ${n('msDigest',s.digestHour,0,23)}</label>
      <label class="inline"><input type="checkbox" id="msAutoUpdate" ${s.autoUpdate!==false?'checked':''}> Update Maxwell Master itself (Windows: downloads new previews and installs them when Master is idle)</label>
      <small>Stable releases always wait for your approval. Changes to protected files (updater, installer, release tools, permissions, workflows, dependencies, Master's own rules) always become pull requests.</small></div>`;
  }
  function collect(){
    const v=id=>$('#'+id)?.value, on=id=>!!$('#'+id)?.checked;
    return {worker:v('msWorker'),reviewer:v('msReviewer'),models:{claude:v('msModelClaude'),codex:v('msModelCodex')},efforts:{claude:v('msEffortClaude'),codex:v('msEffortCodex')},adapt:on('msAdapt'),
      budget:{dailyUsd:+v('msDaily'),perTaskUsd:+v('msTask'),tasksPerDay:+v('msTasks'),failuresInARow:+v('msFails')},
      taskMinutes:+v('msMinutes'),pauseMinutes:+v('msPause'),schedule:{from:+v('msFrom'),to:+v('msTo'),days:[...document.querySelectorAll('.msDay:checked')].map(x=>+x.value)},
      ci:{beforeMerge:on('msCi'),systems:[...document.querySelectorAll('.msSys:checked')].map(x=>x.value)},
      release:{after:+v('msAfter')},issues:on('msIssues'),closeIssues:on('msCloseIssues'),digestHour:+v('msDigest'),autoUpdate:on('msAutoUpdate')};
  }
  function draw(){
    if(!data)return;
    const tabs=[['overview','home','Overview'],['work','check','Work'],['activity','history','Activity'],['learned','spark','Learned'],['settings','settings','Settings']];
    const body='<div class="settingsPages">'+tabs.map(([k,i,l])=>btn('masterTab',i,l,k===tab?'selected':'','',k)).join('')+'</div><div class="masterBody">'+
      ({overview,work,activity,learned,settings}[tab]||overview)()+'</div>';
    const running=data.status==='running'||data.status==='stopping';
    const foot='<small class="grow">'+esc(STATUS[data.status]||data.status)+'</small>'+
      (tab==='work'?btn('masterIntake','search','Find work now','link','Read coverage, test logs, the plan and issues'):'')+
      (tab==='overview'&&!running?btn('masterRelease','spark','Prepare a release now','link','Write and test a release candidate from the merged work'):'')+
      (tab==='overview'?btn('masterDigest','note','Write digest','link')+btn('masterUpdate','sync','Check for a new preview','link'):'')+
      btn('dismiss','','Close','outline')+
      (tab==='settings'?btn('masterSave','check','Save settings','primary'):running?btn('masterPause','clock','Pause','outline')+btn('masterStop','stop','Stop','outline'):btn('masterStart','bolt','Start','primary'));
    modal('Maxwell Master',body,foot,true);
    pristine=tab==='settings'?JSON.stringify(collect()):null;
  }
  async function load(){data=await call('masterView');draw();}
  async function act(op,arg){
    let done='';
    if(op==='masterOpen'){tab=arg||tab;confirm='';return load();}
    if(op==='masterTab'){
      // Leaving Settings with changes saves them: the Start button is on the other pages, so
      // changes that needed Save settings were lost on the way to it. If they cannot be saved
      // (the loop is running), the error shows and Settings stays open.
      if(tab==='settings'&&arg!=='settings'&&pristine!==null&&JSON.stringify(collect())!==pristine){
        data=await call('masterSettings',collect());sync(data);done='Master settings saved';
      }
      tab=arg;confirm='';draw();if(done)say(done);
      if(tab==='settings'&&!data.choices){data=await call('masterModels');if(tab==='settings')draw();}
      return;
    }
    if(op==='masterApprove'){
      if(confirm!=='approve'){confirm='approve';return draw();}
      confirm='';
      say('Publishing… GitHub builds and tests it before anyone gets it.');
      data=await call('masterApprove',{version:data.release.version,commit:data.release.commit});
    }
    else if(op==='masterSave'){data=await call('masterSettings',collect());done='Master settings saved';}
    else if(op==='masterItem'){const [action,...key]=String(arg).split(':');data=await call('masterItem',{action,key:key.join(':')});}
    else if(op==='masterIntake'){say('Looking for work…');data=await call('masterIntake');}
    else if(op==='masterRelease'){say('Preparing a release candidate. Its tests on GitHub take a while.');data=await call('masterRelease');}
    else if(op==='masterUpdate'){say('Checking for a new Master preview…');data=await call('masterUpdate');done=data.staged?'Maxwell Master '+data.staged+' is ready to install.':data.update?'Maxwell Master '+data.update.label+' is available.':'This is the newest Master preview.';}
    else if(op==='masterUpdateInstall'){say('Installing… Maxwell Master closes and opens again.');data=await call('masterUpdateInstall');}
    else data=await call(op);
    sync(data);
    if(dlg.open&&dlg.querySelector('.masterBody'))draw();
    inspector();
    // After drawing, which replaces the window's message line.
    if(done)say(done);
  }
  // The side panel's summary from a full view.
  function sync(value){
    if(!value?.counts||!state)return;
    state.master={...(state.master||{}),status:value.status,step:value.step,item:value.item,reason:value.reason,spent:value.spent.today,tasks:value.spent.tasksToday,daily:value.budget.dailyUsd,
      ready:value.counts.ready,needsYou:value.counts.waiting+value.counts.proposed,merged:value.counts.merged,release:value.release?{version:value.release.version,status:value.release.status}:null,repo:!!value.settings.repo};
  }
  // Live updates from the engine.
  function update(value){
    if(!value||!state)return;
    data=value;
    sync(value);
    if(dlg.open&&dlg.querySelector('.masterBody')&&tab!=='settings')draw();
    inspector();
  }
  return {side,act,update,active};
})();
