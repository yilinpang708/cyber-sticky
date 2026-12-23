const KEY='cyber-sticky-notes-v2';
const OLD_KEY='suishou-tasks-v1';
const CREATE_LOCK_KEY='cyber-sticky-create-lock-v1';
const COLORS=['yellow','pink','green','blue','white'];
const COLOR_LABELS={yellow:'淡黄色',pink:'淡粉色',green:'淡绿色',blue:'淡蓝色',white:'白色'};
const API_URL='https://api.pangyilin.com/api/organize';
const send=window.__TAURI__?.http?.fetch?.bind(window.__TAURI__.http)||window.fetch.bind(window);
async function appFetch(url, options){
  for(let attempt=0;attempt<2;attempt++){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),22000);
    try{
      const res=await send(url,{...options,signal:controller.signal});
      if(![502,503,504].includes(res.status))return res;
    }catch(err){
      if(err.name!=='AbortError'&&err.name!=='TypeError')throw err;
    }finally{clearTimeout(timer)}
    if(!attempt)await new Promise(resolve=>setTimeout(resolve,900));
  }
  throw new Error('网络或 AI 服务暂时不可用，原文已保留，请重试');
}
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
const id=()=>`${Date.now()}-${Math.random().toString(36).slice(2) }`;
const $=s=>document.querySelector(s);
let notes=[];let activeNoteId=null;let recognition=null;let listening=false;let drag=null;let press=null;let tear=null;let deleted=null;let livePeel=null;let lastNoteCreatedAt=0;let createPressLocked=false;

$('#date').textContent=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long'}).format(new Date());

function defaultNote(x=52,y=40){return {id:id(),createdAt:Date.now(),x,y,color:'yellow',tilt:-0.35,tasks:[]}}
function emptyNote(n){return !n.tasks||n.tasks.length===0}
function acquireCreateLock(){const now=Date.now();const last=Number(localStorage.getItem(CREATE_LOCK_KEY)||0);if(now-last<2200)return false;localStorage.setItem(CREATE_LOCK_KEY,String(now));return true}
function load(){
 try{notes=JSON.parse(localStorage.getItem(KEY)||'[]')}catch{notes=[]}
 if(!Array.isArray(notes)){notes=[]}
 if(!notes.length&&!localStorage.getItem(KEY)){
  let old=[];try{old=JSON.parse(localStorage.getItem(OLD_KEY)||'[]')}catch{}
  if(Array.isArray(old)&&old.length){const first=defaultNote(52,40);first.tasks=old;notes=[first];save(false)}
 }
 notes=notes.map((n,i)=>({...defaultNote(52+i*26,40+i*22),...n,tasks:Array.isArray(n.tasks)?n.tasks:[]}));
 const before=notes.length;notes=dedupeBurstNotes(notes);if(notes.length!==before)save(false);
}
function dedupeBurstNotes(list){
 const kept=[];
 for(const n of list){
  const duplicate=emptyNote(n)&&kept.some(k=>emptyNote(k)&&Math.abs((k.createdAt||0)-(n.createdAt||0))<5000&&Math.hypot((k.x||0)-(n.x||0),(k.y||0)-(n.y||0))<120);
  if(!duplicate)kept.push(n);
 }
 if(kept.length>3&&kept.every(emptyNote))return kept.slice(0,1);
 return kept;
}
function save(shouldRender=true){localStorage.setItem(KEY,JSON.stringify(notes));if(shouldRender)render()}
function note(id){return notes.find(n=>n.id===id)}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function clamp(v,min,max){return Math.max(min,Math.min(max,v))}
function isControl(el){return !!el.closest('button,input,textarea,summary,details,.composer,.color-menu')}

function render(){
 $('#canvas').innerHTML=notes.map(renderNote).join('');
}
function renderNote(n){
 const current=n.tasks.filter(t=>t.date===today()),open=current.filter(t=>!t.done),done=current.filter(t=>t.done);
 const tasks=open.length?open.map((t,i)=>`<div class="task"><button class="check" data-action="toggle" data-note="${n.id}" data-task="${t.id}" aria-label="完成任务"></button><span class="number">${String(i+1).padStart(2,"0")}</span><input data-action="edit" data-note="${n.id}" data-task="${t.id}" value="${escapeHtml(t.text)}" aria-label="任务内容"><button class="remove" data-action="remove" data-note="${n.id}" data-task="${t.id}">×</button></div>`).join(''):'';
 const doneHtml=done.length?`<details class="completed" open><summary>已完成 · ${done.length}</summary>${done.map(t=>`<div class="done-task"><button class="check checked" data-action="toggle" data-note="${n.id}" data-task="${t.id}">✓</button><span>${escapeHtml(t.text)}</span></div>`).join("")}</details>`:'';
 return `<article class="note" data-note="${n.id}" data-color="${n.color}" style="left:${n.x}px;top:${n.y}px;--tilt:${n.tilt||0}deg"><div class="note-head" data-drag-handle></div><div class="note-body"><div class="task-list">${tasks}</div><div class="question" data-question="${n.id}"></div><div class="composer hidden" data-composer="${n.id}"><textarea data-draft="${n.id}" placeholder="你说的内容会出现在这里，也可以直接输入…"></textarea><div class="composer-actions"><span data-status="${n.id}">AI 会帮你整理成清单</span><div><button data-action="cancel" data-note="${n.id}">取消</button><button class="confirm" data-action="organize" data-note="${n.id}">AI 整理</button></div></div></div><div class="voice-wrap"><button class="voice" data-action="voice" data-note="${n.id}" aria-label="开始录音"><span class="mic"><i></i><i></i><i></i></span></button><p data-voice-hint="${n.id}">今天要做啥？</p></div>${doneHtml}</div></article>`;
}

function showComposer(noteId){activeNoteId=noteId;document.querySelector(`[data-composer="${noteId}"]`)?.classList.remove('hidden');document.querySelector(`[data-draft="${noteId}"]`)?.focus()}
function hideComposer(noteId){document.querySelector(`[data-composer="${noteId}"]`)?.classList.add('hidden')}
function setStatus(noteId,text){const el=document.querySelector(`[data-status="${noteId}"]`);if(el)el.textContent=text}
function setListening(noteId,v){listening=v;document.querySelectorAll('.voice').forEach(b=>b.classList.remove('active'));if(v)document.querySelector(`[data-action="voice"][data-note="${noteId}"]`)?.classList.add('active');const hint=document.querySelector(`[data-voice-hint="${noteId}"]`);if(hint)hint.textContent=v?'再点一下停止':'今天要做啥？';setStatus(noteId,v?'正在听…':'AI 会帮你整理成清单')}
function stopVoice(){recognition?.stop();recognition=null;if(activeNoteId)setListening(activeNoteId,false)}
function startVoice(noteId){showComposer(noteId);const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){setStatus(noteId,'当前浏览器不支持语音，请直接输入');return}if(listening)stopVoice();const draft=document.querySelector(`[data-draft="${noteId}"]`);recognition=new SR();let final=draft.value;recognition.lang='zh-CN';recognition.continuous=true;recognition.interimResults=true;recognition.onresult=e=>{let interim='';for(let i=e.resultIndex;i<e.results.length;i++){const text=e.results[i][0].transcript;e.results[i].isFinal?final+=text:interim+=text}draft.value=final+interim};recognition.onend=()=>setListening(noteId,false);recognition.onerror=()=>setListening(noteId,false);recognition.start();activeNoteId=noteId;setListening(noteId,true)}
async function organize(noteId,btn){const n=note(noteId);const draft=document.querySelector(`[data-draft="${noteId}"]`);const transcript=draft?.value.trim();if(!n||!transcript)return;stopVoice();btn.disabled=true;btn.textContent='整理中…';setStatus(noteId,'AI 正在理解…');try{const current=n.tasks.filter(t=>t.date===today()&&!t.done).map(t=>t.text);const res=await appFetch(API_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({transcript,existingTasks:current})});const out=await res.json();if(!res.ok)throw new Error(out.error||'AI 暂时没有整理成功');n.tasks.push(...out.tasks.map(text=>({id:id(),text,done:false,date:today()})));save();showComposer(noteId);hideComposer(noteId);if(out.followUp){const q=document.querySelector(`[data-question="${noteId}"]`);if(q)q.innerHTML=`<button data-action="follow" data-note="${noteId}">↳ AI 想确认：${escapeHtml(out.followUp)}</button>`}}catch(e){setStatus(noteId,e.message)}finally{btn.disabled=false;btn.textContent='AI 整理'}}
function addNote(x,y){
 const now=Date.now();
 if(document.querySelectorAll('.note').length===0&&notes.length===0)localStorage.setItem(KEY,'[]');
 if(now-lastNoteCreatedAt<2200)return null;
 notes=dedupeBurstNotes(notes);
 if(notes.some(n=>emptyNote(n)&&now-(n.createdAt||0)<2200))return null;
 lastNoteCreatedAt=now;
 const c=$('#canvas').getBoundingClientRect();
 const n=defaultNote(clamp(x-c.left-153,8,c.width-322),clamp(y-c.top-70,8,c.height-360));
 n.tilt=(Math.random()*1.2-.6).toFixed(2);
 notes.push(n);
 save();
 return n;
}
function showColorMenu(noteId,x,y){const menu=$('#colorMenu');menu.innerHTML=`<p class="menu-title">切换颜色</p><div class="swatches">${COLORS.map(c=>`<button class="swatch" data-action="color" data-note="${noteId}" data-color="${c}" title="${COLOR_LABELS[c]}" style="background:${swatchColor(c)}"></button>`).join("")}</div>`;menu.style.left=x+'px';menu.style.top=y+'px';menu.classList.remove('hidden')}
function swatchColor(c){return {yellow:'#fff3b7',pink:'#ffdce7',green:'#e1f2ce',blue:'#dbeeff',white:'#fffefa'}[c]}
function toast(message,action){const el=$('#toast');el.innerHTML=action?`${message} <button id="undoDelete">撤销</button>`:message;el.classList.remove('hidden');clearTimeout(el._t);el._t=setTimeout(()=>el.classList.add('hidden'),4200)}
function persistNotes(){localStorage.setItem(KEY,JSON.stringify(notes))}
function commitDelete(noteId){
 const index=notes.findIndex(n=>n.id===noteId);if(index<0)return null;
 deleted={note:notes[index],index};
 notes=notes.filter(n=>n.id!==noteId);
 persistNotes();
 return deleted;
}
function afterDeleteVisual(){render();toast('已撕掉便利贴',true)}
function deleteNote(noteId){
 const el=document.querySelector(`[data-note="${noteId}"]`);
 if(!commitDelete(noteId))return;
 if(!el){afterDeleteVisual();return}
 if(window.Peel&&Peel.supported){playPeelDelete(el,afterDeleteVisual)}else{el.classList.add('tearing');setTimeout(afterDeleteVisual,260)}
}
function makePeelStage(noteEl){
 const rect=noteEl.getBoundingClientRect();const clone=noteEl.cloneNode(true);const color=noteEl.dataset.color||'yellow';
 clone.querySelectorAll('input,textarea,button').forEach(el=>{if(el.tagName==='INPUT'||el.tagName==='TEXTAREA')el.setAttribute('value',el.value||el.getAttribute('value')||'');el.disabled=true});
 const stage=document.createElement('div');stage.className='peel-stage';stage.style.left=rect.left+'px';stage.style.top=rect.top+'px';stage.style.width=rect.width+'px';stage.style.height=rect.height+'px';stage.dataset.color=color;
 const top=document.createElement('div');top.className='peel-top';top.appendChild(clone);
 const back=document.createElement('div');back.className='peel-back';
 const bottom=document.createElement('div');bottom.className='peel-bottom';
 stage.append(top,back,bottom);document.body.appendChild(stage);
 noteEl.style.visibility='hidden';
 try{
  const p=new Peel(stage,{corner:Peel.Corners.BOTTOM_LEFT,backReflection:true,backReflectionAlpha:.18,bottomShadowDarkAlpha:.55,bottomShadowLightAlpha:.18,backShadowAlpha:.16,topShadowAlpha:.28});
  p.setPeelPath(0,rect.height,rect.width*.18,rect.height*.72,rect.width*.74,rect.height*.22,rect.width+90,-95);
  p.setFadeThreshold(.78);
  p.setTimeAlongPath(.08);
  return {stage,p,noteEl};
 }catch(e){stage.remove();return null}
}
function setPeelProgress(obj,t){const v=clamp(t,.06,1);obj.p.setTimeAlongPath(v);obj.stage.style.opacity=String(1-Math.max(0,v-.72)/.28)}
function animatePeel(obj,from,to,duration,done){const start=performance.now();function frame(now){const t=Math.min(1,(now-start)/duration);const eased=from+(to-from)*(1-Math.pow(1-t,3));setPeelProgress(obj,eased);if(t<1)requestAnimationFrame(frame);else done?.()}requestAnimationFrame(frame)}
function playPeelDelete(noteEl,done){const obj=makePeelStage(noteEl);if(!obj){noteEl.classList.add('tearing');setTimeout(done,260);return}animatePeel(obj,.18,1,260,()=>{obj.stage.remove();done()})}

document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b){$('#colorMenu').classList.add('hidden');return}const a=b.dataset.action,nid=b.dataset.note,tid=b.dataset.task;if(a!=='color')$('#colorMenu').classList.add('hidden');const n=note(nid);if(a==='voice')listening&&activeNoteId===nid?stopVoice():startVoice(nid);if(a==='cancel'){stopVoice();const d=document.querySelector(`[data-draft="${nid}"]`);if(d)d.value='';hideComposer(nid)}if(a==='organize')organize(nid,b);if(a==='toggle'&&n){n.tasks=n.tasks.map(t=>t.id===tid?{...t,done:!t.done}:t);save()}if(a==='remove'&&n){n.tasks=n.tasks.filter(t=>t.id!==tid);save()}if(a==='follow')showComposer(nid);if(a==='color'&&n){n.color=b.dataset.color;const el=document.querySelector(`[data-note="${nid}"]`);if(el)el.dataset.color=n.color;save(false);$('#colorMenu').classList.add('hidden')}if(b.id==='undoDelete'&&deleted){notes.splice(deleted.index,0,deleted.note);deleted=null;persistNotes();render();$('#toast').classList.add('hidden')}});
document.addEventListener('change',e=>{if(e.target.dataset.action==='edit'){const n=note(e.target.dataset.note);if(n){n.tasks=n.tasks.map(t=>t.id===e.target.dataset.task?{...t,text:e.target.value}:t);save(false)}}});
document.addEventListener('contextmenu',e=>{const el=e.target.closest('.note');if(!el)return;e.preventDefault();showColorMenu(el.dataset.note,e.clientX,e.clientY)});
document.addEventListener('pointerdown',e=>{if(e.target.closest('.color-menu'))return;if(e.button!==0)return;const noteEl=e.target.closest('.note');$('#colorMenu').classList.add('hidden');if(noteEl&&!isControl(e.target)){const r=noteEl.getBoundingClientRect();const nid=noteEl.dataset.note;const fromCorner=e.clientX<r.left+r.width*.34&&e.clientY>r.top+r.height*.66;tear={nid,startX:e.clientX,startY:e.clientY,time:Date.now(),fromCorner,active:false};if(fromCorner){livePeel=window.Peel&&Peel.supported?makePeelStage(noteEl):null;if(livePeel)setPeelProgress(livePeel,.08);e.preventDefault();return}if(e.target.closest('[data-drag-handle]')){const n=note(nid);drag={nid,dx:e.clientX-n.x,dy:e.clientY-n.y};noteEl.classList.add('lifting');e.preventDefault()}return}if(e.target.closest('.canvas')&&!press&&!createPressLocked&&Date.now()-lastNoteCreatedAt>2200){createPressLocked=true;press={x:e.clientX,y:e.clientY,pointerId:e.pointerId,created:false,timer:null};press.timer=setTimeout(()=>{if(!press||press.created)return;press.created=true;if(acquireCreateLock())addNote(press.x,press.y);$('#pressRing').classList.add('hidden')},900);const ring=$('#pressRing');ring.style.left=e.clientX+'px';ring.style.top=e.clientY+'px';ring.classList.remove('hidden')}});
document.addEventListener('pointermove',e=>{if(press&&e.pointerId===press.pointerId&&!press.created&&(Math.abs(e.clientX-press.x)>8||Math.abs(e.clientY-press.y)>8)){clearTimeout(press.timer);press=null;createPressLocked=false;$('#pressRing').classList.add('hidden')}if(tear&&tear.fromCorner&&livePeel){const dx=e.clientX-tear.startX,dy=e.clientY-tear.startY;const progress=clamp((dx+Math.abs(Math.min(dy,0)))/210,0,1);setPeelProgress(livePeel,.08+progress*.76)}if(drag){const n=note(drag.nid);if(n){const c=$('#canvas').getBoundingClientRect();n.x=clamp(e.clientX-drag.dx,4,c.width-90);n.y=clamp(e.clientY-drag.dy,4,c.height-90);const el=document.querySelector(`[data-note="${drag.nid}"]`);if(el){el.style.left=n.x+'px';el.style.top=n.y+'px'}}}});
document.addEventListener('pointerup',e=>{if(press&&e.pointerId===press.pointerId){clearTimeout(press.timer);press=null;createPressLocked=false;$('#pressRing').classList.add('hidden')}if(drag){document.querySelector(`[data-note="${drag.nid}"]`)?.classList.remove('lifting');save(false);drag=null}if(tear){const dx=e.clientX-tear.startX,dy=e.clientY-tear.startY,dt=Date.now()-tear.time;const el=document.querySelector(`[data-note="${tear.nid}"]`);if(tear.fromCorner&&dx>105&&dy<-68&&dt<1600){if(livePeel){if(commitDelete(tear.nid)){animatePeel(livePeel,Number(livePeel.stage.style.opacity)<1?.78:.82,1,180,()=>{livePeel.stage.remove();livePeel=null;afterDeleteVisual()})}else{livePeel.stage.remove();livePeel=null}}else deleteNote(tear.nid)}else if(livePeel){animatePeel(livePeel,.28,.06,160,()=>{livePeel.noteEl.style.visibility='';livePeel.stage.remove();livePeel=null})}else if(el){el.style.removeProperty('--drag-x');el.style.removeProperty('--drag-y');el.style.removeProperty('--drag-rot');el.style.removeProperty('--lift')}tear=null}});
document.addEventListener('pointercancel',e=>{if(press&&e.pointerId===press.pointerId){clearTimeout(press.timer);press=null;createPressLocked=false;$('#pressRing').classList.add('hidden')}if(livePeel){livePeel.noteEl.style.visibility='';livePeel.stage.remove();livePeel=null}tear=null;drag=null});
document.addEventListener('mouseup',()=>{if(press){clearTimeout(press.timer);press=null}createPressLocked=false;$('#pressRing').classList.add('hidden')});
document.addEventListener('touchend',()=>{if(press){clearTimeout(press.timer);press=null}createPressLocked=false;$('#pressRing').classList.add('hidden')});

load();render();

// The desktop app emits this event when Option + Space is pressed.
if(window.__TAURI__?.event){
 window.__TAURI__.event.listen('quick-create',()=>{
  const c=$('#canvas').getBoundingClientRect();
  const n=addNote(c.left+c.width/2,c.top+c.height/2);
  if(n)setTimeout(()=>document.querySelector(`[data-action="voice"][data-note="${n.id}"]`)?.focus(),0);
 });
}
