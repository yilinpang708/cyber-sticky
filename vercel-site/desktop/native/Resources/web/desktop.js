(() => {
 const bridge = payload => window.webkit.messageHandlers.desktop.postMessage(payload);
 const scope = window.desktopNoteId;
 document.body.classList.add(scope ? 'desktop-note' : 'desktop-board');
 const originalRender = render;
 const dismiss=()=>{
  window.showWelcome=false;
  document.querySelector('.welcome')?.remove();
 };
 document.addEventListener('click',e=>{
  if(e.target.closest('.voice,.welcome-close'))dismiss();
 },true);
 let applied = false;
 let restore = false;
 document.addEventListener('click', e=>{if(e.target.closest('#undoDelete'))restore=true;},true);
 render = () => {
  if (scope) $('#canvas').innerHTML = notes.filter(n => n.id === scope).map(renderNote).join('');
  else originalRender();
  if(!notes.length || notes[0].tasks.length) dismiss();
  if(scope && window.showWelcome){
   document.querySelector('.note-body')?.insertAdjacentHTML('afterbegin',
    '<section class="welcome"><button class="welcome-close" aria-label="关闭教学">×</button>'+
    '<strong>你好，Cyber Sticky</strong>'+
    '点下方圆钮，说出待办，再点「AI 整理」。<br>'+
    '按 ⌥ 空格新建，或授权后长按桌面 1 秒。<br>'+
    '拖动空白处移动，右键换色。<br>'+
    '从左下角滑向右上角，撕掉这张便签。</section>');
  }
 };
 const persist = () => {
  localStorage.setItem(KEY, JSON.stringify(notes));
  if (!applied) bridge({action:'save', scope:scope || null, notes,restore});
  restore=false;
 };
 save = (shouldRender=true) => { persist(); if(shouldRender) render(); };
 persistNotes = persist;
 window.desktopSync = state => {
  applied = true;
  const drafts = [...document.querySelectorAll('textarea')].map(el=>({key:el.dataset.draft,value:el.value,shown:!el.closest('.composer').classList.contains('hidden')}));
  notes = scope ? state.filter(n=>n.id===scope) : state.map((n,i)=>({...n,x:24+(i%3)*326,y:24+Math.floor(i/3)*360}));
  localStorage.setItem(KEY, JSON.stringify(notes));
  render();
  for(const d of drafts){const el=document.querySelector(`[data-draft="${d.key}"]`);if(el){el.value=d.value;if(d.shown)showComposer(d.key);}}
  applied = false;
 };
 window.desktopSync(window.desktopInitialNotes || []);
 window.fetch = (url, options={}) => {
  if(String(url).includes('/api/organize')) return new Promise((resolve,reject)=>{
   const token=crypto.randomUUID();
   window.desktopRequests[token]={resolve,reject};
   bridge({action:'organize',token,body:JSON.parse(options.body||'{}')});
  });
  return Promise.reject(new Error('不支持的网络请求'));
 };
 window.desktopRequests = {};
 window.desktopResponse = (token,ok,data,status) => {
  const p=window.desktopRequests[token];if(!p)return;delete window.desktopRequests[token];
  p.resolve({ok,status,json:async()=>data});
 };
 // Capture is explicitly started and stopped by the original voice button.
 class NativeRecognition {
  constructor(){this.onresult=null;this.onerror=null;this.onend=null;}
  start(){window.desktopRecognition=this;bridge({action:'speechStart'});}
  stop(){bridge({action:'speechStop'});this.onend?.();}
 }
 window.SpeechRecognition = NativeRecognition;
 window.desktopSpeech = (text,final=false,error=null) => {
  const r=window.desktopRecognition;if(!r)return;
  if(error){r.onerror?.({error});if(activeNoteId)setStatus(activeNoteId,error);return;}
  const result=[{transcript:text}];result.isFinal=final;
  r.onresult?.({resultIndex:0,results:[result]});
  if(final)r.onend?.();
 };
 window.desktopSpeechEnded = () => window.desktopRecognition?.onend?.();
 if(scope){
  const grip=document.createElement('div');grip.className='resize-grip';grip.title='拖动调整大小';document.body.append(grip);
  document.addEventListener('pointerdown',e=>{
   if(e.button!==0)return;
   const resize=!!e.target.closest('.resize-grip');
   if(!resize){
    const paper=e.target.closest('.note');
    if(!paper || isControl(e.target) || e.target.closest('.task,.question button'))return;
    const r=paper.getBoundingClientRect();
    if(e.clientX<r.left+r.width*.34 && e.clientY>r.top+r.height*.66)return;
   }
   e.preventDefault();e.stopImmediatePropagation();
   bridge({action:resize?'resize':'drag',x:e.clientX,y:e.clientY});
  },true);
 }
 window.addEventListener('pagehide',()=>bridge({action:'speechStop'}));
 bridge({action:'ready'});
})();
