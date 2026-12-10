/* Local PCR length analysis. Independent implementation; pydna's separation
 * of the annealing footprint and 5' tail informed the data model (no code copied).
 * Uses immutable biological coordinates, never drawn lengths or offsets. */
function validatePrimerAnalysis(value){
  if(!value||value.version!==1||!Array.isArray(value.pairs)||value.pairs.length>100)throw Error('PCR 引物组格式不正确（最多 100 组）。');
  const ids=new Set();return {version:1,pairs:value.pairs.map(p=>{const pair=validatePCRPair(p);if(!pair.id||ids.has(pair.id))throw Error('PCR 引物组编号重复或缺失。');ids.add(pair.id);return pair;})};
}
function validatePCRPair(p){
  if(!p||!['annotation','sequence'].includes(p.mode)||!['single','comparison'].includes(p.scope))throw Error('PCR 计算模式不正确。');
  const id=String(p.id||'');if(id&&!/^p[a-z0-9_-]{1,80}$/i.test(id))throw Error('PCR 引物组编号不正确。');
  const name=String(p.name||'未命名引物组');if(name.length>150)throw Error('引物组名称最多 150 字。');
  const out={id,name,scope:p.scope,mode:p.mode,forwardSequence:'',reverseSequence:'',forwardAnneal:null,reverseAnneal:null,bindings:{}};
  for(const side of ['forward','reverse']){
    const seq=String(p[side+'Sequence']||'').replace(/\s/g,'').toUpperCase();
    if(seq.length>500||seq&&!/^[ACGT]+$/.test(seq))throw Error('引物序列仅支持 A/C/G/T，最多 500 nt；请去掉名称和修饰符号。');
    out[side+'Sequence']=seq;const n=p[side+'Anneal'];
    if(n!==undefined&&n!==null){if(!Number.isInteger(n)||n<10||n>seq.length)throw Error('3′结合长度须为 10 nt 至整条引物长度。');out[side+'Anneal']=n;}
  }
  for(const row of ['before','after','single']){
    const b=p.bindings?.[row];if(!b)continue;
    const binding={sourceKey:String(b.sourceKey||''),forwardId:String(b.forwardId||''),reverseId:String(b.reverseId||''),forwardTail:b.forwardTail??0,reverseTail:b.reverseTail??0};
    if(binding.sourceKey.length>80||!/^(?:f\d+)?$/.test(binding.forwardId)||!/^(?:f\d+)?$/.test(binding.reverseId))throw Error('PCR 注释绑定格式不正确。');
    for(const side of ['forward','reverse']){
      if(!Number.isInteger(binding[side+'Tail'])||binding[side+'Tail']<0||binding[side+'Tail']>1000)throw Error('5′附加长度须为 0–1000 nt 的整数。');
      binding[side+'Direction']=b[side+'Direction']??0;
      if(![0,1,-1].includes(binding[side+'Direction']))throw Error('PCR 方向须为自动、→ 或 ←。');
    }
    out.bindings[row]=binding;
  }
  return out;
}
const pcrSourceKeys=new WeakMap();
function pcrSourceKey(r){
  if(pcrSourceKeys.has(r))return pcrSourceKeys.get(r);
  // Two small deterministic fingerprints identify source metadata/sequence;
  // this is an identity guard, not a cryptographic integrity claim.
  const data=JSON.stringify([r.sourceFile,r.length,r.topology,r.sourceHash||'',r.features.map(f=>[f.id,f.name,f.type,f.direction,f.segments,!!f.approximate,...(f.primerSequence?[f.primerSequence]:[])]),r.sequence||'']);
  let a=2166136261,b=5381;for(let i=0;i<data.length;i++){a=Math.imul(a^data.charCodeAt(i),16777619);b=Math.imul(b,33)^data.charCodeAt(i);}
  const key='pcr1-'+(a>>>0).toString(16)+'-'+(b>>>0).toString(16);pcrSourceKeys.set(r,key);return key;
}
function pcrRows(pair,p){return pair.scope==='comparison'?['before','after']:['single'];}
function pcrRecord(row,p=project){return row==='single'?p.record:p.comparison?.[row]?.record;}
function pcrRowName(row){return {single:'当前质粒',before:'编辑前',after:'编辑后'}[row];}
function pcrAnnotationBinding(r,id,tail,override=0,seq='',anneal=null){
  const f=r.features.find(f=>f.id===id);if(!f)throw Error('请选择源图谱中的两条引物。');
  if(![0,1,-1].includes(override))throw Error('PCR 方向须为自动、→ 或 ←。');
  if(f.approximate)throw Error(f.name+'：源坐标含 < / >，无法给出确定长度。');
  const sorted=f.segments.map(s=>[...s]).sort((a,b)=>a[0]-b[0]),merged=[];
  for(const s of sorted){const last=merged.at(-1);if(last&&s[0]<last[1])throw Error(f.name+'：结合区段重叠。');if(last&&s[0]===last[1])last[1]=s[1];else merged.push(s);}
  const length=merged.reduce((sum,[a,b])=>sum+b-a,0);let start;
  if(merged.length===1)start=merged[0][0];
  else if(r.topology==='circular'&&merged.length===2&&merged[0][0]===0&&merged[1][1]===r.length)start=merged[1][0];
  else throw Error(f.name+'：结合区不连续，不能当作一条连续引物。');
  let direction=override||f.direction,directionBasis=override?'手动确认（未核对序列）':'源注释（未核对序列）';
  const sequenceSource=seq?'input':f.primerSequence?'imported':null;
  if(sequenceSource==='imported'){
    seq=f.primerSequence;
    // The imported binding interval supplies a known footprint, not a guessed
    // minimum match. Verify the entire 3′ suffix and account for its 5′ tail.
    anneal=length;
  }
  seq=String(seq).replace(/\s/g,'').toUpperCase();
  if(seq){
    if(!/^[ACGT]+$/.test(seq)||seq.length>500)throw Error(f.name+'：引物含不确定碱基或不支持的字符，不能确定匹配方向；请输入明确的 A/C/G/T 序列。');
    if(anneal!==null&&(!Number.isInteger(anneal)||anneal<10||anneal>seq.length))throw Error(f.name+'：3′结合长度须为 10 nt 至整条引物长度。');
    if(seq.length<10)throw Error('请输入至少 10 nt 的引物序列（5′→3′）。');
    if(!r.sequence)throw Error('此记录未保存完整 DNA 序列；请重新导入原始 .dna / GenBank 文件。');
    const footprintLength=anneal??seq.length,footprint=seq.slice(-footprintLength);
    // Inspect this interval directly: repeats elsewhere cannot relocate this primer
    // or cause coordinate verification to hit the whole-template search limit.
    const target=(r.sequence+r.sequence.slice(0,r.topology==='circular'?length-1:0)).slice(start,start+length);
    const directions=footprintLength===length?[1,-1].filter(d=>target===(d===1?footprint:pcrReverseComplement(footprint))):[];
    if(!directions.length)throw Error(f.name+'：输入序列的结合区与所选注释坐标不一致；请核对 3′结合长度，或切换“输入任意序列”查找真实位置。');
    if(override){
      if(!directions.includes(override))throw Error(f.name+'：手动方向与输入序列在所选坐标上的匹配方向不一致。');
      directionBasis='手动确认 + 序列核对';
    }else{
      if(directions.length!==1)throw Error(f.name+'：序列在所选坐标上两个方向均匹配，不能自动确定；请手动确认方向。');
      direction=directions[0];directionBasis=sequenceSource==='imported'?'导入引物序列匹配所选坐标':'序列匹配所选坐标';
      if([-1,1].includes(f.direction)&&f.direction!==direction)throw Error(f.name+'：序列匹配方向与源注释冲突；请核对序列，或手动确认 PCR 方向。');
    }
    tail=seq.length-footprintLength;
  }
  if(![-1,1].includes(direction))throw Error(f.name+'：源注释没有明确方向；可输入引物序列自动检测，或手动选择 → / ←。');
  return {name:f.name,start,length,direction,tail,directionBasis,sequenceVerified:!!seq,sequenceSource};
}
function pcrReverseComplement(seq){return [...seq].reverse().map(c=>({A:'T',C:'G',G:'C',T:'A'}[c])).join('');}
function pcrSequenceBindings(r,seq,n,name){
  if(seq.length<10)throw Error('请输入至少 10 nt 的引物序列（5′→3′）。');
  if(!r.sequence)throw Error('此记录未保存完整 DNA 序列；请重新导入原始 .dna / GenBank 文件，或用图谱坐标计算。');
  const length=n??seq.length;if(length>r.length)return [];
  const footprint=seq.slice(-length),target=r.sequence+(r.topology==='circular'?r.sequence.slice(0,length-1):''),hits=[];
  for(const direction of [1,-1]){
    const needle=direction===1?footprint:pcrReverseComplement(footprint);let at=target.indexOf(needle);
    while(at>=0&&at<r.length){hits.push({name,start:at,length,direction,tail:seq.length-length,directionBasis:'序列自动匹配',sequenceVerified:true,sequenceSource:'input'});if(hits.length>64)throw Error(name+'：匹配位点超过 64 个，请使用更具体的结合区或图谱坐标。');at=target.indexOf(needle,at+1);}
  }
  return hits;
}
function pcrProduct(r,f,rp){
  if(f.direction===rp.direction)return null;
  const plus=f.direction===1?f:rp,minus=f.direction===-1?f:rp;
  let span=minus.start+minus.length-plus.start;
  if(r.topology==='circular')span=((span%r.length)+r.length)%r.length||r.length;
  // Overlapping binding footprints and more than one lap are not modeled.
  if(span<plus.length+minus.length||span>r.length)return null;
  return {forward:f,reverse:rp,templateLength:span,gap:span-f.length-rp.length,length:span+f.tail+rp.tail,crossOrigin:plus.start+span>r.length};
}
function calculatePCRRecord(pair,row,r){
  if(!r)return {row,status:'missing',message:'请先导入'+pcrRowName(row)+'文件。',candidates:[]};
  const result={row,sourceFile:r.sourceFile,status:'error',message:'',candidates:[],method:pair.mode==='sequence'?'序列完全匹配':'源注释坐标（未核对结合序列）'};
  try{
    let forward,reverse;
    if(pair.mode==='annotation'){
      const b=pair.bindings[row];if(!b)throw Error('请选择该模板上的两条引物。');
      if(b.sourceKey!==pcrSourceKey(r)){result.status='stale';result.message='源文件已更换，请重新选择两条引物，确认当前坐标。';return result;}
      forward=[pcrAnnotationBinding(r,b.forwardId,b.forwardTail,b.forwardDirection,pair.forwardSequence,pair.forwardAnneal)];reverse=[pcrAnnotationBinding(r,b.reverseId,b.reverseTail,b.reverseDirection,pair.reverseSequence,pair.reverseAnneal)];
      result.method='源注释坐标；F 方向：'+forward[0].directionBasis+'；R 方向：'+reverse[0].directionBasis+(forward[0].sequenceVerified&&reverse[0].sequenceVerified?'（已核对结合序列）':'（未完整核对两条结合序列）');
    }else{
      forward=pcrSequenceBindings(r,pair.forwardSequence,pair.forwardAnneal,'引物 F');reverse=pcrSequenceBindings(r,pair.reverseSequence,pair.reverseAnneal,'引物 R');
    }
    result.forwardHits=forward.length;result.reverseHits=reverse.length;
    if(!forward.length||!reverse.length){result.status='no-product';result.message=(!forward.length?'F ':'')+(!reverse.length?'R ':'')+'未找到完全匹配的结合位点。';return result;}
    for(const f of forward)for(const rp of reverse){const c=pcrProduct(r,f,rp);if(c){result.candidates.push(c);if(result.candidates.length>100)throw Error('候选扩增片段超过 100 个，请使用更具体的引物或图谱坐标。');}}
    result.candidates.sort((a,b)=>a.length-b.length||a.forward.start-b.forward.start||a.reverse.start-b.reverse.start);
    result.status=result.candidates.length===1?'unique':result.candidates.length?'multiple':'no-product';
    result.message=result.status==='unique'?'唯一候选片段':result.status==='multiple'?`${result.candidates.length} 个候选片段；不能认定为单一条带`:'没有相向且结合区不重叠的引物组合；请核对源方向和位置。';
    if(pair.mode==='sequence'&&/[^ACGT]/.test(r.sequence))result.message+=' 模板含不确定碱基，相关位置不视为完全匹配。';
  }catch(e){result.status='error';result.message=e.message;result.candidates=[];}
  return result;
}
function calculatePCRProject(input,p=project){
  const pair=validatePCRPair(input),rows=pcrRows(pair,p).map(row=>calculatePCRRecord(pair,row,pcrRecord(row,p)));
  const delta=rows.length===2&&rows.every(r=>r.status==='unique')?rows[1].candidates[0].length-rows[0].candidates[0].length:null;
  return {pair,rows,delta};
}
function savePCRPair(input){
  const pair=validatePCRPair(input);if(pair.mode==='sequence'&&(pair.forwardSequence.length<10||pair.reverseSequence.length<10))throw Error('请先输入完整引物序列。');
  if(pair.mode==='annotation'&&!pcrRows(pair).some(row=>pair.bindings[row]?.forwardId&&pair.bindings[row]?.reverseId))throw Error('请至少为一个模板选好两条引物。');
  const state=validatePrimerAnalysis(project.primerAnalysis||{version:1,pairs:[]}),at=state.pairs.findIndex(p=>p.id===pair.id);
  if(at<0){if(state.pairs.length>=100)throw Error('最多保存 100 组引物。');pair.id='p'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10);state.pairs.push(pair);}else state.pairs[at]=pair;
  remember();project.primerAnalysis=state;persist();return clone(pair);
}
function pcrBindingLabel(b,r){const end=(b.start+b.length-1)%r.length+1;return `${b.name}: ${b.start+1}–${end} ${b.direction===1?'→':'←'}${b.start+b.length>r.length?'（跨起点）':''}`;}
function pcrCSVCell(v){let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function pcrCSV(results,p=project){
  const rows=[['引物组','模板','源文件','计算方式','状态','预期产物_bp','F_5prime附加_nt','R_5prime附加_nt','F_结合位置_1based','R_结合位置_1based','跨起点','说明']];
  for(const result of results)for(const row of result.rows){const r=pcrRecord(row.row,p);for(const c of row.candidates.length?row.candidates:[null])rows.push([result.pair.name,pcrRowName(row.row),row.sourceFile||'',row.method||'',row.status,c?.length,c?.forward.tail,c?.reverse.tail,c&&pcrBindingLabel(c.forward,r),c&&pcrBindingLabel(c.reverse,r),c?(c.crossOrigin?'是':'否'):'',row.message]);}
  return '\ufeff'+rows.map(row=>row.map(pcrCSVCell).join(',')).join('\r\n');
}
let pcrDraft=null,pcrLastResult=null;
function newPCRDraft(){return {id:'',name:'鉴定引物组',scope:project.comparison.before||project.comparison.after?'comparison':'single',mode:'annotation',forwardSequence:'',reverseSequence:'',forwardAnneal:null,reverseAnneal:null,bindings:{}};}
function pcrEligible(f){return f.type==='primer_bind'||/(?:[-_\s][FR]|[-_](?:F|R)\d*)$/i.test(f.name);}
function renderPCRSources(){
  const showAll=$('pcr-all-features').checked;
  $('pcr-sources').innerHTML=pcrRows(pcrDraft).map(row=>{const r=pcrRecord(row),b=pcrDraft.bindings[row]||{},stale=r&&b.sourceKey&&b.sourceKey!==pcrSourceKey(r);
    const options=side=>'<option value="">选择引物（源注释）</option>'+(r?r.features.filter(f=>showAll||pcrEligible(f)||!stale&&b[side+'Id']===f.id).map(f=>`<option value="${f.id}" ${!stale&&b[side+'Id']===f.id?'selected':''}>${esc(f.name)} · ${recordCoordinates(f)} · ${f.direction===1?'→':f.direction===-1?'←':'方向未定'}</option>`).join(''):'');
    const fields=side=>{
      const seq=String(pcrDraft[side+'Sequence']||'').replace(/\s/g,'').toUpperCase(),anneal=pcrDraft[side+'Anneal'],dir=stale?0:b[side+'Direction']??0;
      const feature=!stale&&r?.features.find(f=>f.id===b[side+'Id']),hasSequence=!!(seq||feature?.primerSequence);
      let tail=seq?seq.length-(anneal??seq.length):b[side+'Tail']??0,status='';
      if(feature){
        try{
          const binding=pcrAnnotationBinding(r,feature.id,tail,dir,seq,anneal);tail=binding.tail;
          status=`<p class="form-note pcr-direction-status">${binding.direction===1?'向右 →':'向左 ←'} · ${esc(binding.directionBasis)}${binding.sequenceVerified?' · 已核对 3′结合区':''}</p>`;
        }catch(e){status=`<p class="pcr-warning pcr-direction-status">${esc(e.message)}</p>`;}
      }
      return `<label>${side==='forward'?'引物 F':'引物 R'}<select data-pcr-row="${row}" data-pcr-side="${side}" ${!r?'disabled':''}>${options(side)}</select></label><label>延伸方向<select data-pcr-direction-row="${row}" data-pcr-side="${side}" ${!r||stale||!b[side+'Id']?'disabled':''}><option value="0" ${dir===0?'selected':''}>自动识别</option><option value="1" ${dir===1?'selected':''}>向右 →</option><option value="-1" ${dir===-1?'selected':''}>向左 ←</option></select></label>${status}<label>该引物 5′附加长度 · nt${hasSequence?'（由序列计算）':''}<input type="number" min="0" max="1000" step="1" value="${Number.isFinite(tail)?Math.max(0,tail):0}" data-pcr-tail-row="${row}" data-pcr-side="${side}" ${hasSequence?'disabled':''}></label>`;
    };
    return `<section class="pcr-source"><h3>${pcrRowName(row)}</h3><p class="form-note">${r?esc(r.sourceFile)+' · '+fmt(r.length)+' bp · '+(r.topology==='circular'?'环状':'线性')+' · '+(r.sequence?'含 DNA 序列':'仅坐标；按序列查找需重新导入'):'尚未导入文件'}</p>${stale?'<p class="pcr-warning">源文件已更换：请重新选择引物，旧绑定不会自动沿用。</p>':''}<div class="pcr-annotation-fields" ${pcrDraft.mode!=='annotation'?'hidden':''}>${['forward','reverse'].map(fields).join('')}</div></section>`;
  }).join('');
}
function renderPCRSaved(){
  const pairs=project.primerAnalysis?.pairs||[];
  $('pcr-saved').innerHTML=pairs.length?pairs.map(p=>`<li><span>${esc(p.name)} <small>${p.scope==='comparison'?'编辑前 / 后':'当前质粒'} · ${p.mode==='sequence'?'序列':'坐标'}</small></span><button data-pcr-load="${p.id}">载入</button><button data-pcr-delete="${p.id}">删除</button></li>`).join(''):'<li class="form-note">尚未保存引物组。保存后会随项目 JSON 一起保留；结果按当前源文件重新计算。</li>';
}
function fillPCRForm(){
  $('pcr-name').value=pcrDraft.name;$('pcr-scope').value=pcrDraft.scope;$('pcr-mode').value=pcrDraft.mode;
  for(const side of ['forward','reverse']){$('pcr-'+side).value=pcrDraft[side+'Sequence'];$('pcr-'+side+'-anneal').value=pcrDraft[side+'Anneal']??'';}
  $('pcr-sequence-fields').hidden=false;$('pcr-coordinate-help').hidden=pcrDraft.mode!=='annotation';renderPCRSources();renderPCRSaved();invalidatePCRResult();
}
function invalidatePCRResult(){pcrLastResult=null;$('pcr-results').innerHTML='';$('pcr-error').textContent='';$('pcr-export').disabled=true;}
function readPCRForm(){
  const pair=clone(pcrDraft);pair.name=$('pcr-name').value;pair.scope=$('pcr-scope').value;pair.mode=$('pcr-mode').value;
  for(const side of ['forward','reverse']){pair[side+'Sequence']=$('pcr-'+side).value;const v=$('pcr-'+side+'-anneal').value;pair[side+'Anneal']=v===''?null:Number(v);}
  if(pair.mode==='annotation')for(const row of pcrRows(pair)){
    const r=pcrRecord(row);if(!r)continue;
    const b=pair.bindings[row];if(!b)continue;
    // A source-key mismatch stays stale until a dropdown is explicitly changed.
    for(const side of ['forward','reverse']){const tail=document.querySelector(`[data-pcr-tail-row="${row}"][data-pcr-side="${side}"]`);if(tail&&!tail.disabled){if(tail.value==='')throw Error('请填写 5′附加长度（没有时为 0）。');b[side+'Tail']=Number(tail.value);}}
  }
  return validatePCRPair(pair);
}
function renderPCRResult(result){
  $('pcr-results').innerHTML=result.rows.map(row=>{const r=pcrRecord(row.row);return `<section class="pcr-result"><h3>${pcrRowName(row.row)}${row.status==='unique'?' · '+fmt(row.candidates[0].length)+' bp':''}</h3><p class="${row.status==='unique'?'form-note':'pcr-warning'}">${esc(row.message)}</p>${row.candidates.length?'<div class="pcr-table-scroll"><table><thead><tr><th>预期产物</th><th>结合位置（1-based）</th><th>跨起点</th></tr></thead><tbody>'+row.candidates.map(c=>`<tr><td><strong>${fmt(c.length)} bp</strong>${c.forward.tail+c.reverse.tail?'<small>模板 '+fmt(c.templateLength)+' bp + 附加 '+(c.forward.tail+c.reverse.tail)+' nt</small>':''}</td><td>${esc(pcrBindingLabel(c.forward,r))}<br>${esc(pcrBindingLabel(c.reverse,r))}</td><td>${c.crossOrigin?'是':'否'}</td></tr>`).join('')+'</tbody></table></div><p class="form-note">'+esc(row.method)+'</p>':''}</section>`;}).join('')+(result.delta!==null?`<p class="pcr-delta">编辑后 − 编辑前：${result.delta>0?'+':''}${fmt(result.delta)} bp${result.pair.mode==='annotation'?'（按各自所选引物；请确认是同一鉴定组合）':''}</p>`:'');
}
function calculatePCRFromForm(){try{pcrDraft=readPCRForm();pcrLastResult=calculatePCRProject(pcrDraft);renderPCRResult(pcrLastResult);$('pcr-error').textContent='';$('pcr-export').disabled=false;return pcrLastResult;}catch(e){invalidatePCRResult();$('pcr-error').textContent=e.message;return null;}}
function initPrimerAnalysis(){
  $('primer-btn').onclick=()=>{pcrDraft=newPCRDraft();fillPCRForm();$('primer-dialog').showModal();};$('pcr-close').onclick=()=>$('primer-dialog').close();
  $('pcr-new').onclick=()=>{pcrDraft=newPCRDraft();fillPCRForm();};
  $('pcr-scope').onchange=()=>{pcrDraft.scope=$('pcr-scope').value;renderPCRSources();invalidatePCRResult();};
  $('pcr-mode').onchange=()=>{pcrDraft.mode=$('pcr-mode').value;$('pcr-sequence-fields').hidden=false;$('pcr-coordinate-help').hidden=pcrDraft.mode!=='annotation';renderPCRSources();invalidatePCRResult();};
  $('pcr-all-features').onchange=()=>{renderPCRSources();invalidatePCRResult();};
  $('pcr-sequence-search').onclick=()=>{$('pcr-mode').value='sequence';$('pcr-mode').onchange();};
  $('pcr-sources').addEventListener('change',e=>{
    const side=e.target.dataset.pcrSide,dirRow=e.target.dataset.pcrDirectionRow,row=e.target.dataset.pcrRow||dirRow;if(!row||!['forward','reverse'].includes(side))return;
    const r=pcrRecord(row);if(!r)return;const old=pcrDraft.bindings[row];
    if(dirRow){
      // A direction change cannot silently validate a replaced source or select a primer.
      if(!old||old.sourceKey!==pcrSourceKey(r)||!old[side+'Id'])return;
      const direction=Number(e.target.value);if(![0,1,-1].includes(direction))return;old[side+'Direction']=direction;
    }else{
      if(!old||old.sourceKey!==pcrSourceKey(r))pcrDraft.bindings[row]={sourceKey:pcrSourceKey(r),forwardId:'',reverseId:'',forwardTail:old?.forwardTail??0,reverseTail:old?.reverseTail??0,forwardDirection:0,reverseDirection:0};
      pcrDraft.bindings[row][side+'Id']=e.target.value;pcrDraft.bindings[row][side+'Direction']=0;
    }
    renderPCRSources();invalidatePCRResult();
  });
  $('primer-dialog').addEventListener('input',e=>{
    const row=e.target.dataset.pcrTailRow,side=e.target.dataset.pcrSide;
    if(row){const b=pcrDraft.bindings[row]||(pcrDraft.bindings[row]={sourceKey:'',forwardId:'',reverseId:'',forwardTail:0,reverseTail:0});b[side+'Tail']=e.target.value===''?'':Number(e.target.value);}
    for(const primer of ['forward','reverse'])if(e.target.id==='pcr-'+primer||e.target.id==='pcr-'+primer+'-anneal'){
      pcrDraft[primer+'Sequence']=$('pcr-'+primer).value;const v=$('pcr-'+primer+'-anneal').value;pcrDraft[primer+'Anneal']=v===''?null:Number(v);renderPCRSources();
    }
    invalidatePCRResult();
  });
  // Do not let app shortcuts modify the project behind a modal with unsaved fields.
  $('primer-dialog').addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey)e.stopPropagation();});
  $('pcr-calculate').onclick=calculatePCRFromForm;
  $('pcr-save').onclick=()=>{try{const pair=readPCRForm();pcrDraft=savePCRPair(pair);renderPCRSaved();calculatePCRFromForm();toast('引物组已保存到项目，可撤销；长期保存请点击“保存项目”。');}catch(e){$('pcr-error').textContent=e.message;}};
  $('pcr-saved').addEventListener('click',e=>{const load=e.target.closest('[data-pcr-load]'),del=e.target.closest('[data-pcr-delete]');if(load){const pair=project.primerAnalysis.pairs.find(p=>p.id===load.dataset.pcrLoad);if(pair){pcrDraft=clone(pair);fillPCRForm();calculatePCRFromForm();}}if(del){remember();project.primerAnalysis.pairs=project.primerAnalysis.pairs.filter(p=>p.id!==del.dataset.pcrDelete);if(pcrDraft.id===del.dataset.pcrDelete){pcrDraft.id='';}persist();renderPCRSaved();}});
  $('pcr-export').onclick=()=>{const result=calculatePCRFromForm();if(result)download(new Blob([pcrCSV([result])],{type:'text/csv;charset=utf-8'}),'PCR鉴定-'+result.pair.name.replace(/[\\/:*?"<>|]/g,'_')+'.csv');};
  $('pcr-export-all').onclick=()=>{try{const pairs=project.primerAnalysis?.pairs||[];if(!pairs.length)throw Error('请先保存至少一组引物。');const results=pairs.map(pair=>calculatePCRProject(pair));download(new Blob([pcrCSV(results)],{type:'text/csv;charset=utf-8'}),'PCR鉴定-所有引物组.csv');}catch(e){$('pcr-error').textContent=e.message;}};
}
