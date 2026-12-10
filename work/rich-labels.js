/* Plain display text plus validated character ranges; no imported HTML. */
let labelEditDraft=null;
function labelBoundary(text,n){return n===0||n===text.length||!(text.charCodeAt(n-1)>=0xd800&&text.charCodeAt(n-1)<=0xdbff&&text.charCodeAt(n)>=0xdc00&&text.charCodeAt(n)<=0xdfff);}
function validateLabelRuns(input,text){
  if(input==null)return[];
  if(!Array.isArray(input)||input.length>300)throw Error('标签局部格式无效。');
  let previous=0;
  return input.map(run=>{
    if(!run||!Number.isInteger(run.start)||!Number.isInteger(run.end)||run.start<previous||run.start<0||run.start>=run.end||run.end>text.length||!labelBoundary(text,run.start)||!labelBoundary(text,run.end))throw Error('标签格式区间超出文字或发生重叠。');
    const clean={start:run.start,end:run.end};previous=run.end;
    for(const key of['bold','italic'])if(Object.hasOwn(run,key)){if(typeof run[key]!=='boolean')throw Error('标签格式应为布尔值。');clean[key]=run[key];}
    if(Object.hasOwn(run,'script')){if(!['normal','sub','super'].includes(run.script))throw Error('标签上下标无效。');clean.script=run.script;}
    return clean;
  }).filter(r=>Object.keys(r).length>2);
}
function labelFormatArray(text,runs){const result=Array.from({length:text.length},()=>({}));for(const r of validateLabelRuns(runs,text))for(let i=r.start;i<r.end;i++)for(const key of['bold','italic','script'])if(Object.hasOwn(r,key))result[i][key]=r[key];return result;}
function compactLabelFormats(formats){
  const result=[];let start=0;
  while(start<formats.length){const format=formats[start],key=JSON.stringify(format);let end=start+1;while(end<formats.length&&JSON.stringify(formats[end])===key)end++;
    if(Object.keys(format).length)result.push({start,end,...format});start=end;
  }
  return result;
}
function richLabelCharacters(text,style){
  const formats=labelFormatArray(text,style.labelRuns||[]),result=[];
  const append=(part,start,script='normal')=>{let offset=start;for(const char of part){const format={...formats[offset]};if(script!=='normal'&&!Object.hasOwn(format,'script'))format.script=script;
    result.push({text:char,format,bold:format.bold??style.bold,italic:format.italic??style.italic,script:format.script||'normal'});offset+=char.length;}};
  let cursor=0;const regex=/([_^])\{([^}]*)\}/g;
  for(const m of text.matchAll(regex)){append(text.slice(cursor,m.index),cursor);append(m[2],m.index+2,m[1]==='_'?'sub':'super');cursor=m.index+m[0].length;}
  append(text.slice(cursor),cursor);return result;
}
function decodeLabelForEditor(style){
  const characters=richLabelCharacters(style.label,style),text=characters.map(c=>c.text).join(''),formats=[];
  for(const c of characters)for(let i=0;i<c.text.length;i++)formats.push({...c.format});
  return{text,labelRuns:compactLabelFormats(formats)};
}
function labelCharacterGroups(characters){
  const groups=[];for(const c of characters){const last=groups[groups.length-1];if(last&&last.bold===c.bold&&last.italic===c.italic&&last.script===c.script)last.text+=c.text;else groups.push({text:c.text,bold:c.bold,italic:c.italic,script:c.script});}return groups;
}
function measureRichCharacters(characters,size,style){
  let width=0;for(const g of labelCharacterGroups(characters)){const scriptSize=g.script==='normal'?size:size*.7;measurement.font=`${g.italic?'italic ':''}${g.bold?'600':'400'} ${scriptSize}px ${featureFont(style)}`;width+=measurement.measureText(g.text).width;}return width;
}
function richLabelLines(characterLines){const lines=characterLines.map(chars=>chars.map(c=>c.text).join(''));lines.richLines=characterLines;return lines;}
function singleRichLabel(text,style){return richLabelLines([richLabelCharacters(text,style)]);}
function wrapRichFeatureText(text,size,maxWidth,style){
  const chars=richLabelCharacters(text,style),chunks=[];let chunk=[];
  for(const c of chars){if(c.text==='\n'){if(chunk.length)chunks.push(chunk);chunks.push([c]);chunk=[];}else{chunk.push(c);if(/\s|-/.test(c.text)){chunks.push(chunk);chunk=[];}}}if(chunk.length)chunks.push(chunk);
  const trim=part=>{const copy=part.slice();while(copy.length&&/\s/.test(copy[0].text))copy.shift();while(copy.length&&/\s/.test(copy[copy.length-1].text))copy.pop();return copy;};
  const result=[];let line=[];
  for(const word of chunks){if(word.length===1&&word[0].text==='\n'){result.push(trim(line));line=[];continue;}
    if(line.length&&measureRichCharacters(line.concat(word),size,style)>maxWidth){result.push(trim(line));line=word.slice();}else line.push(...word);
  }
  if(line.length||!result.length||chars.at(-1)?.text==='\n')result.push(trim(line));return richLabelLines(result);
}
function richLineCharacters(lines,index,style){return lines.richLines?.[index]||richLabelCharacters(lines[index],{...style,labelRuns:[]});}
function measureFeatureLine(lines,index,style){return measureRichCharacters(richLineCharacters(lines,index,style),style.fontSize,style);}
function richFeatureLineSVG(lines,index,style,size){
  return labelCharacterGroups(richLineCharacters(lines,index,style)).map(g=>`<tspan font-weight="${g.bold?600:400}" font-style="${g.italic?'italic':'normal'}" baseline-shift="${g.script==='normal'?'0':g.script}" font-size="${g.script==='normal'?size:size*.7}">${esc(g.text)}</tspan>`).join('');
}
function rebaseLabelRuns(oldText,newText,runs){
  if(oldText===newText)return clone(runs||[]);
  const old=labelFormatArray(oldText,runs||[]);let prefix=0,suffix=0;
  while(prefix<oldText.length&&prefix<newText.length&&oldText[prefix]===newText[prefix])prefix++;
  while(prefix>0&&(!labelBoundary(oldText,prefix)||!labelBoundary(newText,prefix)))prefix--;
  while(suffix<oldText.length-prefix&&suffix<newText.length-prefix&&oldText[oldText.length-1-suffix]===newText[newText.length-1-suffix])suffix++;
  while(suffix>0&&(!labelBoundary(oldText,oldText.length-suffix)||!labelBoundary(newText,newText.length-suffix)))suffix--;
  const inherit=old[prefix]||old[Math.max(0,prefix-1)]||{},inserted=newText.length-prefix-suffix;
  return compactLabelFormats([...old.slice(0,prefix),...Array.from({length:inserted},()=>({...inherit})),...old.slice(oldText.length-suffix)]);
}
function formatLabelSelection(draft,start,end,action){
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||start>=end||end>draft.text.length||!labelBoundary(draft.text,start)||!labelBoundary(draft.text,end))throw Error('请先选中要设置格式的文字。');
  const formats=labelFormatArray(draft.text,draft.labelRuns),selection=formats.slice(start,end);let patch;
  if(action==='bold'||action==='italic')patch={[action]:!selection.every(f=>(f[action]??draft.base[action])===true)};
  else if(action==='sub'||action==='super')patch={script:selection.every(f=>(f.script||'normal')===action)?'normal':action};
  else if(action==='normal')patch={bold:false,italic:false,script:'normal'};
  else if(action==='inherit')patch=null;
  else throw Error('未知的文字格式。');
  for(let i=start;i<end;i++)formats[i]=patch?{...formats[i],...patch}:{};
  return compactLabelFormats(formats);
}
function editLabelContext(target){
  if(target.row){const slot=project.comparison[target.row];return{record:slot?.record,style:slot?.styles[target.id]};}
  return{record:project.record,style:project.styles[target.id]};
}
function commitLabelDraft(draft){
  const current=editLabelContext(draft.target);if(!current.style||current.record!==draft.record)throw Error('项目或源文件已切换，请重新打开标签编辑。');
  if(typeof draft.text!=='string'||draft.text.length>300)throw Error('标签最多 300 个字符。');
  const runs=validateLabelRuns(draft.labelRuns,draft.text),s=current.style;
  if(s.label===draft.text&&JSON.stringify(s.labelRuns)===JSON.stringify(runs))return false;
  remember();s.label=draft.text;s.labelRuns=runs;persist();return true;
}
function renderLabelEditorPreview(){
  if(!labelEditDraft)return;
  const d=labelEditDraft,style={...d.base,label:d.text,labelRuns:d.labelRuns},preview=$('label-edit-preview');
  preview.style.fontFamily=featureFont(style);preview.innerHTML=labelCharacterGroups(richLabelCharacters(d.text,style)).map(g=>`<span style="font-weight:${g.bold?600:400};font-style:${g.italic?'italic':'normal'};vertical-align:${g.script==='normal'?'baseline':g.script};font-size:${g.script==='normal'?'1em':'.7em'}">${esc(g.text)}</span>`).join('');
  const textarea=$('label-edit-text'),selected=textarea.value.slice(textarea.selectionStart,textarea.selectionEnd);
  $('label-selection-status').textContent=selected?`已选择 ${Array.from(selected).length} 个字符`:'在输入框中选中文字，再点击格式按钮。';
}
function openLabelEditor(id,row=null){
  if(!id)return;const target={id,row},current=editLabelContext(target);if(!current.style)return;
  if(row)project.comparison.active=row;selectFeature(id);
  const decoded=decodeLabelForEditor(current.style);labelEditDraft={...decoded,target,record:current.record,base:clone(current.style)};
  $('label-edit-text').value=decoded.text;$('label-edit-error').textContent='';$('label-edit-source').textContent='展示标签；源注释名称、位置和方向保留。';
  $('label-edit-dialog').showModal();$('label-edit-text').focus();$('label-edit-text').setSelectionRange(0,decoded.text.length);renderLabelEditorPreview();
}
function applyLabelEditorFormat(action){
  if(!labelEditDraft)return;const input=$('label-edit-text'),start=input.selectionStart,end=input.selectionEnd;
  try{labelEditDraft.labelRuns=formatLabelSelection(labelEditDraft,start,end,action);$('label-edit-error').textContent='';renderLabelEditorPreview();input.focus();input.setSelectionRange(start,end);}
  catch(error){$('label-edit-error').textContent=error.message;}
}
function saveLabelEditor(){
  if(!labelEditDraft)return false;
  try{const draft=labelEditDraft;commitLabelDraft(draft);labelEditDraft=null;$('label-edit-dialog').close();selectFeature(draft.target.id);renderHeader();toast('标签文字与局部格式已保存，可撤销。');return true;}
  catch(error){$('label-edit-error').textContent=error.message;return false;}
}
function initRichLabels(){
  $('drawing').addEventListener('dblclick',e=>{const text=e.target.closest('[data-label]');if(!text||linkPicking)return;e.preventDefault();openLabelEditor(text.dataset.label,text.closest('[data-row]')?.dataset.row||null);});
  $('inspector').addEventListener('click',e=>{if(e.target.closest('#edit-rich-label'))openLabelEditor(selectedId,project.view.layout==='comparison'?project.comparison.active:null);});
  $('label-edit-text').addEventListener('input',()=>{if(!labelEditDraft)return;const text=$('label-edit-text').value;labelEditDraft.labelRuns=rebaseLabelRuns(labelEditDraft.text,text,labelEditDraft.labelRuns);labelEditDraft.text=text;renderLabelEditorPreview();});
  for(const event of['select','keyup','mouseup'])$('label-edit-text').addEventListener(event,renderLabelEditorPreview);
  $('label-format-toolbar').addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault();});
  $('label-format-toolbar').addEventListener('click',e=>{const button=e.target.closest('[data-label-format]');if(button)applyLabelEditorFormat(button.dataset.labelFormat);});
  $('label-edit-save').onclick=saveLabelEditor;
  $('label-edit-cancel').onclick=()=>{labelEditDraft=null;$('label-edit-dialog').close();};
  $('label-edit-dialog').addEventListener('cancel',()=>{labelEditDraft=null;});
  document.addEventListener('keydown',e=>{
    if(!labelEditDraft||!(e.metaKey||e.ctrlKey)||e.altKey)return;
    const key=e.key.toLowerCase();if(!['b','i','s','o','e','enter'].includes(key))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(key==='b'||key==='i')applyLabelEditorFormat(key==='b'?'bold':'italic');
    else if(key==='s'){if(saveLabelEditor())$('save-btn').click();}
    else if(key==='enter')saveLabelEditor();
  },true);
}
