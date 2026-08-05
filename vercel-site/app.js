const KEY='suishou-tasks-v1';
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const id=()=>`${Date.now()}-${Math.random().toString(36).slice(2)}`;
let tasks=[];let carry=[];let recognition=null;let listening=false;
const $=s=>document.querySelector(s);
try{tasks=JSON.parse(localStorage.getItem(KEY)||'[]');carry=tasks.filter(t=>t.date<today()&&!t.done)}catch{}
$('#date').textContent=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long'}).format(new Date());
function save(){localStorage.setItem(KEY,JSON.stringify(tasks));render()}
function render(){
 const current=tasks.filter(t=>t.date===today()),open=current.filter(t=>!t.done),done=current.filter(t=>t.done);$('#count').textContent=`${open.length} 件待完成`;
 $('#carry').innerHTML=carry.length?`<div class="carryover"><span>昨天还有 ${carry.length} 件事没完成</span><div><button data-carry="ignore">忽略</button><button class="solid-small" data-carry="add">添加到今天</button></div></div>`:'';
 $('#tasks').innerHTML=open.length?open.map((t,i)=>`<div class="task"><button class="check" data-toggle="${t.id}" aria-label="完成任务"></button><span class="number">${String(i+1).padStart(2,'0')}</span><input data-edit="${t.id}" value="${escapeHtml(t.text)}" aria-label="任务内容"><button class="remove" data-remove="${t.id}">×</button></div>`).join(''):`<div class="empty"><span>清单还是空的</span><p>点一下，说出你今天想做的事</p></div>`;
 $('#completed').classList.toggle('hidden',!done.length);$('#completedTitle').textContent=`已完成 · ${done.length}`;$('#doneTasks').innerHTML=done.map(t=>`<div class="done-task"><button class="check checked" data-toggle="${t.id}">✓</button><span>${escapeHtml(t.text)}</span></div>`).join('');
}
function escapeHtml(s){return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.toggle){tasks=tasks.map(t=>t.id===b.dataset.toggle?{...t,done:!t.done}:t);save()}if(b.dataset.remove){tasks=tasks.filter(t=>t.id!==b.dataset.remove);save()}if(b.dataset.carry==='ignore'){carry=[];render()}if(b.dataset.carry==='add'){const ids=new Set(carry.map(t=>t.id));tasks=tasks.map(t=>ids.has(t.id)?{...t,date:today()}:t);carry=[];save()}});
document.addEventListener('change',e=>{if(e.target.dataset.edit){tasks=tasks.map(t=>t.id===e.target.dataset.edit?{...t,text:e.target.value}:t);save()}});
function showComposer(){ $('#composer').classList.remove('hidden');$('#draft').focus();$('#question').innerHTML=''; }
$('#voice').onclick=()=>listening?stopVoice():startVoice();
function startVoice(){showComposer();const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){$('#status').textContent='当前浏览器不支持语音，请直接输入';return}recognition=new SR();let final=$('#draft').value;recognition.lang='zh-CN';recognition.continuous=true;recognition.interimResults=true;recognition.onresult=e=>{let interim='';for(let i=e.resultIndex;i<e.results.length;i++){const text=e.results[i][0].transcript;e.results[i].isFinal?final+=text:interim+=text}$('#draft').value=final+interim};recognition.onend=()=>setListening(false);recognition.onerror=()=>setListening(false);recognition.start();setListening(true)}
function stopVoice(){recognition?.stop();setListening(false)}function setListening(v){listening=v;$('#voice').classList.toggle('active',v);$('#voiceHint').textContent=v?'再点一下停止':'点一下，告诉我你要做什么';$('#status').textContent=v?'正在听…':'AI 会帮你整理成清单'}
$('#cancel').onclick=()=>{stopVoice();$('#draft').value='';$('#composer').classList.add('hidden')};
$('#organize').onclick=async()=>{const transcript=$('#draft').value.trim();if(!transcript)return;stopVoice();$('#organize').disabled=true;$('#organize').textContent='整理中…';$('#status').textContent='AI 正在理解…';try{const current=tasks.filter(t=>t.date===today()&&!t.done).map(t=>t.text);const res=await fetch('/api/organize',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({transcript,existingTasks:current})});const out=await res.json();if(!res.ok)throw new Error(out.error||'AI 暂时没有整理成功');tasks.push(...out.tasks.map(text=>({id:id(),text,done:false,date:today()})));$('#draft').value='';$('#composer').classList.add('hidden');if(out.followUp)$('#question').innerHTML=`<button class="question" id="follow">↳ AI 想确认：${escapeHtml(out.followUp)}</button>`;save()}catch(e){$('#status').textContent=e.message}finally{$('#organize').disabled=false;$('#organize').textContent='AI 整理'}};
document.addEventListener('click',e=>{if(e.target.id==='follow')showComposer()});render();
