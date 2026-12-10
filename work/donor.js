/* Independent tracks + explicit interval links, inspired by pyGenomeViz.
 * A drawing link is user-provided; it does not imply measured homology.
 */
let linkDraft=null,linkPicking=null;
function cancelLinkDraft(){linkDraft=null;linkPicking=null;}
function validateTrackLinks(input,c){
  if(input===undefined)return[];
  if(!Array.isArray(input)||input.length>200)throw Error('连线数据无效或超过 200 条。');
  const ids=new Set();
  return input.map(l=>{
    if(!l||!/^l\d+$/.test(l.id)||ids.has(l.id))throw Error('连线标识无效或重复。');
    ids.add(l.id);
    if(!COMPARISON_ROWS.includes(l.fromRow)||!COMPARISON_ROWS.includes(l.toRow)||Math.abs(COMPARISON_ROWS.indexOf(l.fromRow)-COMPARISON_ROWS.indexOf(l.toRow))!==1)throw Error('请选择相邻两行中的元件建立连接。');
    for(const side of['from','to'])if(!c[l[side+'Row']]?.record.features.some(f=>f.id===l[side+'Feature']))throw Error('连线端点不属于对应源文件。');
    const out={id:l.id,name:String(l.name||'区间连接').slice(0,100),fromRow:l.fromRow,fromFeature:l.fromFeature,toRow:l.toRow,toFeature:l.toFeature,color:'#6887A9',width:1.5,dashed:true,band:false,visible:true};
    if(/^#[0-9a-f]{6}$/i.test(l.color))out.color=l.color;
    if(Number.isFinite(l.width))out.width=clamp(l.width,1,8);
    for(const key of['dashed','band','visible'])if(typeof l[key]==='boolean')out[key]=l[key];
    for(const side of['from','to']){
      const start=l[side+'Start']??0,end=l[side+'End']??100;
      if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>100||start>end)throw Error('连接区间需要满足 0 ≤ 起点 ≤ 终点 ≤ 100。');
      out[side+'Start']=start;out[side+'End']=end;
    }
    return out;
  });
}
function donorControls(){const c=project.comparison;return `<div class="donor-settings">`+
  checkControl('showDonor',c.showDonor,'显示 Donor 第三行','comparison')+
  (c.showDonor?field('Donor 行名称',textControl('donorLabel',c.donorLabel,'comparison'))+
  field('Donor 水平偏移',numControl('donorOffset',c.donorOffset,-1000,1000,5,'comparison',project.view.scale!=='schematic'),'示意单位。默认居中；按 bp 模式使用源区间与手动锚点。')+
  `<button id="open-track-links" class="width-full">连线设置 · 图上点选两端</button>`:'')+`</div>`;}
function threeRowGeometry(compact=paperEnabled()){
  const c=project.comparison,rows=Object.fromEntries(COMPARISON_ROWS.map(row=>[row,compact?paperRow(row):prepareComparisonRow(row)]));
  const aligned=c.alignment==='anchor'&&rows.before.anchorValid&&rows.after.anchorValid;
  for(const r of Object.values(rows))r.shift=aligned&&r.anchorValid?-r.anchor:0;
  if(project.view.scale==='schematic'){
    if(!aligned||!rows.donor.anchorValid){
      const lo=Math.min(rows.before.shift,rows.after.shift),hi=Math.max(rows.before.max+rows.before.shift,rows.after.max+rows.after.shift);
      rows.donor.shift=(lo+hi-rows.donor.max)/2;
    }
    rows.donor.shift+=c.donorOffset;
  }
  const min=Math.min(0,...Object.values(rows).map(r=>r.shift)),max=Math.max(1,...Object.values(rows).map(r=>r.max+r.shift));
  const left=compact?(c.showRowLabels?125:40):155,width=compact?1060-left:870,factor=width/Math.max(1,max-min);
  for(const r of Object.values(rows))r.x=u=>left+(u+r.shift-min)*factor;
  return{rows,aligned,factor,anchorX:left-min*factor};
}
function threeRowLayout(exportMode){
  const compact=paperEnabled(),g=threeRowGeometry(compact),c=project.comparison,v=project.view,drawings={};
  const titleLines=c.showTitle?wrapText(c.title,v.titleSize,970):[];
  const titleH=c.showTitle?Math.max(45,titleLines.length*v.titleSize*1.3+25):0;
  let next=titleH+18;
  for(const row of COMPARISON_ROWS){
    const raw=compact?drawPaperRow(g.rows[row],exportMode):comparisonRowDrawing(g.rows[row],exportMode);
    const d=compact?{...raw,top:next+raw.above,baseY:0}: {...raw,top:next};
    d.base=d.top+d.baseY;d.lower=compact?d.base+d.below:d.top+d.height;drawings[row]=d;
    next=d.lower+c.rowGap;
  }
  return{...g,compact,drawings,titleLines,height:Math.ceil(drawings.after.lower+30+(c.showFooter?25:0))};
}
function trackEndpoint(l,side,layout){
  const row=l[side+'Row'],r=layout.rows[row],d=layout.drawings?.[row];
  if(!r?.slot)return null;
  const item=r.items.find(i=>i.f.id===l[side+'Feature'])||r.pins?.find(i=>i.f.id===l[side+'Feature']);
  if(!item||item.unavailable)return null;
  // Partly clipped endpoints stay saved but are not drawn at a misleading edge.
  if(item.f.segments.some(([a,b])=>a<r.slot.rangeStart-1||b>r.slot.rangeEnd))return null;
  const a=item.u??item.a,b=item.u??item.b;
  const points=[l[side+'Start'],l[side+'End']].map(p=>r.x(a+(b-a)*p/100));
  const base=(d?.base??0)-(item.lane||0)*48-item.s.offset;
  return{row,points,y:base,half:item.s.thickness/2};
}
function trackLinkWarnings(){
  if(project.view.layout!=='comparison'||!project.comparison.showDonor||!project.comparison.showLinks)return[];
  const g=threeRowGeometry(),missing=project.comparison.links.filter(l=>l.visible&&(!trackEndpoint(l,'from',g)||!trackEndpoint(l,'to',g)));
  return missing.length?[`${missing.length} 条连线的端点已隐藏或被区间裁剪，暂不绘制；连接设置仍保留。`]:[];
}
function trackLinksSVG(layout){
  if(!project.comparison.showLinks)return'';
  let body='';
  for(const l of project.comparison.links){
    if(!l.visible)continue;
    const a=trackEndpoint(l,'from',layout),b=trackEndpoint(l,'to',layout);if(!a||!b)continue;
    const downward=b.y>a.y,ay=a.y+(downward?a.half+4:-a.half-4),by=b.y+(downward?-b.half-4:b.half+4);
    const points=[[a.points[0],ay],[a.points[1],ay],[b.points[1],by],[b.points[0],by]];
    let glyph=l.band?pathEl(poly(points),l.color,'none',0,'fill-opacity=".13"'):'';
    for(let i=0;i<2;i++)glyph+=lineEl([[a.points[i],ay],[b.points[i],by]],l.color,l.width,l.dashed?'stroke-dasharray="5 4"':'');
    body+=`<g><title>${esc(l.name)} · ${esc(comparisonRowLabel(a.row))} → ${esc(comparisonRowLabel(b.row))} · 手动指定连接</title>${glyph}</g>`;
  }
  return body;
}
function buildThreeRowSVG(exportMode=false){
  const g=threeRowLayout(exportMode),c=project.comparison,v=project.view,H=g.height;
  let content=g.compact||v.featureShading?paperDefs():'';
  if(v.whiteBackground)content+=`<rect width="1100" height="${H}" fill="white"/>`;
  content+=g.titleLines.map((t,i)=>basicText(550,32+i*v.titleSize*1.3,t,v.titleSize,'#263b55','middle','font-weight="600"')).join('');
  content+=trackLinksSVG(g);
  if(g.aligned&&c.showAnchor)content+=lineEl([[g.anchorX,g.drawings.before.base],[g.anchorX,g.drawings.after.base]],'#b5c7df',1,'stroke-dasharray="4 5"');
  for(const row of COMPARISON_ROWS){const d=g.drawings[row];
    content+=`<g transform="translate(0 ${d.top})" ${exportMode?'':`data-row="${row}"`}>`+
    (c.showRowLabels?basicText(g.compact?8:28,d.baseY+5,comparisonRowLabel(row),c.rowLabelSize,'#324c6b','start','font-weight="600"'):'')+d.body+'</g>';
  }
  if(c.before&&c.donor&&c.after&&c.showArrow){
    const xx=(g.compact?40:155)+(g.compact?1020:870)*c.arrowPosition/100;
    const yy=g.drawings.donor.lower+c.rowGap/2;
    content+=lineEl([[xx,yy-17],[xx,yy+12]],c.arrowColor,3)+pathEl(poly([[xx-9,yy+6],[xx,yy+19],[xx+9,yy+6]]),c.arrowColor)+basicText(xx+23,yy+4,c.relation,c.relationFontSize,'#263b55','start','font-weight="600"');
  }
  if(c.showFooter)content+=basicText(550,H-12,v.scale==='schematic'?'Schematic · user-defined links · not to scale':'Shared bp scale · user-defined links',c.footerFontSize,'#8394a9');
  return`<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="${H}" viewBox="0 0 1100 ${H}" font-family="${esc(v.fontFamily)}" role="img" aria-label="编辑前 Donor 编辑后三行图"><title>${esc(c.title)}</title><desc>三份独立源记录；连接由用户指定，不代表已计算序列同源性。</desc>${content}</svg>`;
}
function defaultTrackLink(){
  const first=row=>project.comparison[row]?.record.features.find(f=>project.comparison[row].styles[f.id].visible)?.id||'';
  return{id:'',name:'区间连接',fromRow:'before',fromFeature:first('before'),toRow:'donor',toFeature:first('donor'),fromStart:0,fromEnd:100,toStart:0,toEnd:100,color:'#6887A9',width:1.5,dashed:true,band:false,visible:true};
}
function connectionOptions(){let options='<option value="">请选择行与元件</option>';
  for(const row of COMPARISON_ROWS){const slot=project.comparison[row];if(!slot)continue;
    options+=`<optgroup label="${esc(comparisonRowLabel(row))}">`+slot.record.features.map(f=>`<option value="${row}:${f.id}">${esc(slot.styles[f.id].label||f.name)}${slot.styles[f.id].visible?'':'（隐藏）'}</option>`).join('')+'</optgroup>';
  }return options;
}
function renderConnectionsInspector(){
  const c=project.comparison;
  if(!c.showDonor){$('inspector').innerHTML='<div class="empty">先点击“添加 Donor 行”。</div>';return;}
  const l=linkDraft||defaultTrackLink(),options=connectionOptions();
  const endpoint=side=>`<div class="form-field"><label class="form-label">${side==='from'?'第一端':'第二端'} · 行与元件</label><select id="link-${side}">${options.replace(`value="${l[side+'Row']}:${l[side+'Feature']}"`,`value="${l[side+'Row']}:${l[side+'Feature']}" selected`)}</select><div class="two-col link-percent"><input id="link-${side}-start" type="number" value="${l[side+'Start']}" min="0" max="100" aria-label="${side} 起点百分比"><input id="link-${side}-end" type="number" value="${l[side+'End']}" min="0" max="100" aria-label="${side} 终点百分比"></div><div class="form-note">0–100% 为模块左端到右端；切点可作为点端点。</div></div>`;
  $('inspector').innerHTML='<div class="inspector-title">三行图连线</div><div class="inspector-meta">先选相邻两行中的元件，再保存连接。手动指定绘图关系。</div>'+
  `<button id="pick-link" class="width-full">在图上依次点选两端</button>${linkPicking?'<p class="form-note">'+(linkPicking.length?'第一端已选，请点相邻行的第二端。':'请点第一端元件。')+'</p><button id="cancel-link-pick">取消点选</button>':''}`+
  checkControl('showLinks',c.showLinks,'显示所有已保存连线','comparison')+'<div class="divider"></div>'+
  `<div class="form-field"><label class="form-label">连接名称（用于列表）</label><input type="text" id="link-name" value="${esc(l.name)}" maxlength="100"></div>`+endpoint('from')+endpoint('to')+
  `<div class="two-col"><div class="form-field"><label class="form-label">颜色</label><input type="color" id="link-color" value="${l.color}"></div><div class="form-field"><label class="form-label">线宽</label><input type="number" id="link-width" value="${l.width}" min="1" max="8" step=".5"></div></div>`+
  `<label class="check-label"><input type="checkbox" id="link-dashed" ${l.dashed?'checked':''}>虚线</label><label class="check-label"><input type="checkbox" id="link-band" ${l.band?'checked':''}>浅色区间带</label>`+
  `<div class="two-col"><button id="save-track-link" class="primary">${l.id?'保存修改':'添加连线'}</button><button id="new-track-link">新建</button></div>`+
  `<div class="divider"></div><div class="track-link-list">${c.links.length?c.links.map(item=>`<div class="track-link-card"><strong>${esc(item.name)}</strong><small>${esc(comparisonRowLabel(item.fromRow))} · ${esc(c[item.fromRow].styles[item.fromFeature].label)} → ${esc(comparisonRowLabel(item.toRow))} · ${esc(c[item.toRow].styles[item.toFeature].label)}</small><div><button data-edit-link="${item.id}">编辑</button><button data-copy-link="${item.id}">复制样式与端点</button><button data-delete-link="${item.id}">删除</button></div></div>`).join(''):'<p class="form-note">尚未建立连接。</p>'}</div>`;
}
function saveTrackLink(input){
  const links=project.comparison.links,id=input.id||'l'+(Math.max(0,...links.map(l=>Number(l.id.slice(1))))+1);
  const clean=validateTrackLinks([{...input,id}],project.comparison)[0];
  const next=[...links.filter(l=>l.id!==id),clean];if(next.length>200)throw Error('最多支持 200 条连接。');
  remember();project.comparison.links=next;linkDraft=clone(clean);changed({list:false,inspector:true});return clean;
}
function readTrackLinkForm(){
  const input={...(linkDraft||defaultTrackLink()),name:$('link-name').value,color:$('link-color').value,width:Number($('link-width').value),dashed:$('link-dashed').checked,band:$('link-band').checked};
  for(const side of['from','to']){
    const [row,id]=$('link-'+side).value.split(':');input[side+'Row']=row;input[side+'Feature']=id;
    for(const edge of['Start','End']){const value=$('link-'+side+'-'+edge.toLowerCase()).value;if(value==='')throw Error('请填写连接区间。');input[side+edge]=Number(value);}
  }return input;
}
function pickTrackEndpoint(row,id){
  if(!linkPicking)return false;
  if(!project.comparison[row]?.styles[id])return false;
  if(linkPicking.length&&Math.abs(COMPARISON_ROWS.indexOf(row)-COMPARISON_ROWS.indexOf(linkPicking[0].row))!==1){toast('第二端请选择相邻行的元件。');return false;}
  linkPicking.push({row,id});panel='connections';
  if(linkPicking.length===2){const[a,b]=linkPicking;linkDraft={...defaultTrackLink(),fromRow:a.row,fromFeature:a.id,toRow:b.row,toFeature:b.id};linkPicking=null;toast('两端已选好，点击“添加连线”保存。');}
  else toast('第一端已选，请点相邻行的元件。');
  renderInspector();return true;
}
function initDonor(){
  $('donor-toggle').onclick=()=>{remember();const c=project.comparison;c.showDonor=!c.showDonor;if(!c.showDonor&&c.active==='donor')c.active='before';panel='comparison';selectedId=activeRecord().features[0]?.id||'';linkPicking=null;renderAll();persist();};
  const open=()=>{linkDraft=null;linkPicking=null;panel='connections';renderInspector();};$('links-btn').onclick=open;
  $('inspector').addEventListener('click',e=>{
    if(e.target.closest('#open-track-links'))return open();
    if(e.target.closest('#pick-link')){linkPicking=[];renderInspector();toast('请在图上点击第一端元件。');return;}
    if(e.target.closest('#cancel-link-pick')){linkPicking=null;renderInspector();return;}
    if(e.target.closest('#save-track-link')){try{saveTrackLink(readTrackLinkForm());toast('连接已保存，可撤销。');}catch(err){toast(err.message);}return;}
    if(e.target.closest('#new-track-link')){linkDraft=null;renderInspector();return;}
    for(const action of['edit','copy','delete']){const el=e.target.closest(`[data-${action}-link]`);if(!el)continue;const item=project.comparison.links.find(l=>l.id===el.dataset[action+'Link']);if(!item)return;
      if(action==='delete'){remember();project.comparison.links=project.comparison.links.filter(l=>l.id!==item.id);if(linkDraft?.id===item.id)linkDraft=null;changed({list:false,inspector:true});}
      else{linkDraft=clone(item);if(action==='copy'){linkDraft.id='';linkDraft.name+=' 副本';}renderInspector();}return;
    }
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&linkPicking){linkPicking=null;renderInspector();return;}
    if(!(e.metaKey||e.ctrlKey)||e.altKey||e.shiftKey||e.repeat)return;
    const action={s:'save-btn',o:'open-project-btn',e:'export-btn'}[e.key.toLowerCase()];if(!action)return;
    e.preventDefault();if(!$(action).disabled)$(action).click();
  });
}
