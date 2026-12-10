/* Local project checkpoints and scoped style editing.
 * Inspired by OVE's version-history workflow; implemented without React/Redux.
 */
const HISTORY_KEY='plasmid-studio-history-v1';
const HISTORY_LIMIT=12,HISTORY_BYTES=2000000;
let lastCheckpointTime=-Infinity;
function projectCaption(p){return p.view.layout==='comparison'?p.comparison.title:p.view.title||p.record.name;}
function readProjectHistory(){
  try{const data=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]');return Array.isArray(data)?data.filter(e=>e&&typeof e.id==='string'&&typeof e.json==='string'&&typeof e.title==='string'&&Number.isFinite(e.time)).slice(0,HISTORY_LIMIT):[];}catch{return[];}
}
function checkpointProject(reason='手动保存恢复点'){
  const json=JSON.stringify(project),history=readProjectHistory();
  if(history[0]?.json===json)return{ok:true,id:history[0].id,duplicate:true};
  const time=Date.now(),entry={id:time.toString(36)+'-'+Math.random().toString(36).slice(2,10),time,title:projectCaption(project),reason,json};
  const next=[entry,...history].slice(0,HISTORY_LIMIT);
  while(next.length>1&&JSON.stringify(next).length*2>HISTORY_BYTES)next.pop();
  if(JSON.stringify(next).length*2>HISTORY_BYTES)return{ok:false,message:'此项目较大，无法放入本地恢复记录；请保存项目文件。'};
  try{localStorage.setItem(HISTORY_KEY,JSON.stringify(next));lastCheckpointTime=time;return{ok:true,id:entry.id};}
  catch{return{ok:false,message:'本地恢复记录空间不足；请保存项目文件。'};}
}
function checkpointBeforeEdit(){if(Date.now()-lastCheckpointTime>=60000)checkpointProject('修改前自动记录');}
function persistNow(){
  clearTimeout(persistTimer);
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify(project));$('save-status').textContent='已自动保存到此设备';return true;}
  catch{$('save-status').textContent='自动保存失败，请保存项目文件';return false;}
}
function renderProjectHistory(){
  const history=readProjectHistory();
  $('history-list').innerHTML=history.length?history.map(e=>{
    let description='无法读取内容';try{const p=JSON.parse(e.json);description=p.view.layout==='comparison'?`编辑前：${p.comparison.before?.record.sourceFile||'未导入'}${p.comparison.showDonor?' / Donor：'+(p.comparison.donor?.record.sourceFile||'未导入'):''} / 编辑后：${p.comparison.after?.record.sourceFile||'未导入'}`:p.record.sourceFile;}catch{}
    return`<li><div><strong>${esc(e.title)}</strong><div>${esc(new Date(e.time).toLocaleString())} · ${esc(e.reason||'恢复点')}</div><small>${esc(description)}</small></div><button data-restore-checkpoint="${esc(e.id)}">恢复</button></li>`;
  }).join(''):'<li>暂无恢复记录。可以先保存一个恢复点。</li>';
}
function restoreCheckpoint(id){
  const entry=readProjectHistory().find(e=>e.id===id);if(!entry)throw Error('该恢复记录已不存在。');
  const next=validateProject(JSON.parse(entry.json));
  checkpointProject('恢复其他版本前');remember();project=next;
  selectedId=activeRecord().features.find(f=>activeStyles()[f.id].visible)?.id||activeRecord().features[0]?.id||'';
  panel=project.view.layout==='comparison'?'comparison':'element';$('search').value='';
  renderAll();persist();return next;
}
function batchFeatures(){
  const q=$('search').value.trim().toLowerCase();
  return activeRecord().features.filter(f=>activeStyles()[f.id].visible&&(f.name+' '+f.type+' '+activeStyles()[f.id].label).toLowerCase().includes(q));
}
function renderBatchInspector(){
  const count=batchFeatures().length,scope=project.view.layout==='comparison'?comparisonRowLabel(project.comparison.active):'当前图谱';
  const option=(prop,label,input,checked=false)=>`<div class="batch-field"><label class="check-label"><input type="checkbox" data-batch-enable="${prop}" ${checked?'checked':''}>${label}</label>${input}</div>`;
  $('inspector').innerHTML=`<div class="inspector-title">批量调整样式</div><div class="inspector-meta">${scope} · <strong>${count} 个元件</strong><br>仅应用于已勾选且匹配左侧搜索的元件。</div>`+
    option('color','元件颜色','<input type="color" data-batch-value="color" value="#397aca" aria-label="批量颜色">',true)+
    option('length','显示长度','<input type="number" data-batch-value="length" value="150" min="10" max="500" aria-label="批量显示长度">')+
    option('thickness','元件厚度','<input type="number" data-batch-value="thickness" value="28" min="6" max="48" aria-label="批量厚度">')+
    option('fontSize','标签字号','<input type="number" data-batch-value="fontSize" value="18" min="1" max="120" aria-label="批量字号">')+
    option('labelPosition','标签位置','<select data-batch-value="labelPosition" aria-label="批量标签位置"><option value="inside">元件内</option><option value="outside">元件外</option></select>')+
    `<button id="apply-batch-styles" class="primary width-full" ${count?'':'disabled'}>应用到这 ${count} 个元件</button><div class="form-note">勾选上方需要修改的项目后应用，可一次撤销。显示长度在自由示意模式生效。</div>`;
}
function applyBatchStyles(changes){
  const keys=Object.keys(changes),ranges={length:[10,500],thickness:[6,48],fontSize:[1,120]};
  if(!keys.length)throw Error('请勾选至少一项要修改的样式。');
  for(const key of keys){const value=changes[key];
    if(key==='color'){if(!/^#[0-9a-f]{6}$/i.test(value))throw Error('请输入有效的颜色。');}
    else if(key==='labelPosition'){if(!['inside','outside'].includes(value))throw Error('标签位置无效。');}
    else if(ranges[key]){const [min,max]=ranges[key];if(!Number.isFinite(value)||value<min||value>max)throw Error(`${key} 应在 ${min}–${max} 之间。`);}
    else throw Error('不支持批量修改此属性。');
  }
  const targets=batchFeatures();if(!targets.length)throw Error('没有匹配搜索且已勾选的元件。');
  remember();for(const f of targets)Object.assign(activeStyles()[f.id],changes);
  changed({inspector:true});return targets.length;
}
// Transfer visual appearance only. IDs, attachments, source direction and label
// offsets belong to one record and must never leak through an external template.
function portableStyle(style){
  const result={};
  for(const key of ['visible','label','labelRuns','color','shape','length','thickness','offset','fontFamily','fontSize','italic','bold','labelVisible','leaderVisible','leaderLength','labelColor','labelPosition','paperRole','paperPlacement','labRole'])if(Object.hasOwn(style,key))result[key]=clone(style[key]);
  return result;
}
function initWorkflow(){
  $('history-btn').onclick=()=>{renderProjectHistory();$('history-dialog').showModal();};
  $('close-history').onclick=()=>$('history-dialog').close();
  $('add-checkpoint').onclick=()=>{const result=checkpointProject();renderProjectHistory();toast(result.ok?(result.duplicate?'当前内容已在最新恢复点中':'已保存本地恢复点'):result.message);};
  $('history-list').addEventListener('click',e=>{const button=e.target.closest('[data-restore-checkpoint]');if(!button)return;try{restoreCheckpoint(button.dataset.restoreCheckpoint);$('history-dialog').close();toast('已恢复该版本；可以撤销本次恢复。');}catch(err){toast('恢复失败：'+err.message);}});
  $('batch-btn').onclick=()=>{panel='batch';renderInspector();};
  $('inspector').addEventListener('click',e=>{
    if(e.target.closest('#confirm-paper-attachment')){try{confirmPaperAttachment(selectedId,activeStyles()[selectedId].attachTo);}catch(err){toast(err.message);}return;}
    const candidate=e.target.closest('#use-paper-candidate');
    if(candidate){const slot=project.comparison[project.comparison.active],f=slot.record.features.find(f=>f.id===selectedId),hit=paperHostCandidates(slot,f).find(h=>h.id===candidate.dataset.host);if(hit)confirmPaperAttachment(selectedId,hit.id,hit.position);return;}
    if(!e.target.closest('#apply-batch-styles'))return;
    try{const changes={};for(const input of $('inspector').querySelectorAll('[data-batch-enable]:checked')){const key=input.dataset.batchEnable,field=$('inspector').querySelector(`[data-batch-value="${key}"]`);changes[key]=field.type==='number'?Number(field.value):field.value;if(field.type==='number'&&field.value==='')throw Error('请输入要应用的数值。');}const count=applyBatchStyles(changes);toast(`已批量修改 ${count} 个元件，可一次撤销。`);}catch(err){toast(err.message);}
  });
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistNow();});
}
