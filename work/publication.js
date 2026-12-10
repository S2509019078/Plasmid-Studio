/* Compact construct drawing: visual order and attachments never edit source coordinates. */
const PAPER_ROLES={auto:'按注释识别',module:'基因 / 表达模块',flank5:'左侧同源臂',flank3:'右侧同源臂',primer:'下方引物',cut:'切点 / 闪电标记',promoter:'启动子',terminator:'终止子',auxiliary:'辅助注释'};
const PAPER_PINS=['primer','cut','promoter','terminator'];
function paperIsPin(f,s){const role=paperRole(f,s);return ['cut','primer'].includes(role)||(['promoter','terminator'].includes(role)&&s.paperPlacement!=='inline');}
function paperRole(f,s){
  if(s?.paperRole&&s.paperRole!=='auto')return s.paperRole;
  const n=f.name.toLowerCase();
  if(/同源臂|homology|flank/.test(n))return /(?:3|right|右)/.test(n)?'flank3':'flank5';
  if(/sgrna|cleavage|cut.?site|切点|靶点|_s_\d+/.test(n))return'cut';
  if(f.type==='primer_bind'||/(?:^|[-_ ])(?:f|r|forward|reverse)$/i.test(n))return'primer';
  if(/terminator/.test(n)||/^t(?:pyr|trp|tef)/.test(n)||f.type==='terminator')return'terminator';
  if(/promoter/.test(n)||/^p(?:pyr|trp|tef)/.test(n)||f.type==='promoter')return'promoter';
  if(/linker|nls|new feature/.test(n)||sourceLength(f)<50)return'auxiliary';
  return'module';
}
function comparisonOrder(fs,styles){return [...fs].sort((a,b)=>(styles[a.id].displayOrder??a.segments[0][0])-(styles[b.id].displayOrder??b.segments[0][0])||a.segments[0][0]-b.segments[0][0]);}
function paperEnabled(){return project.view.layout==='comparison'&&project.comparison.presentation==='paper'&&project.view.scale==='schematic';}
function paperInspector(f,s){
  if(project.view.layout!=='comparison')return'';
  const slot=project.comparison[project.comparison.active],order=movableComparisonFeatures(slot),i=order.findIndex(g=>g.id===f.id);
  const options={'':'未确认 · 按源坐标预览'};
  for(const g of order)if(g.id!==f.id&&slot.styles[g.id].visible&&!paperIsPin(g,slot.styles[g.id]))options[g.id]=slot.styles[g.id].label;
  if(s.attachTo&&!options[s.attachTo])options[s.attachTo]=(slot.styles[s.attachTo]?.label||s.attachTo)+'（当前未显示）';
  const candidates=paperHostCandidates(slot,f),suggestion=candidates[0];
  const status=s.attachTo?(s.attachmentConfirmed?'已确认并保存在项目中。':'旧项目中的附着关系尚未确认。'):suggestion?`坐标候选：${esc(suggestion.label)}${suggestion.distance===0?'（区间重叠）':'（最近区间）'}。请结合源注释确认。`:'没有可用的附着元件。';
  const action=s.attachTo&&!s.attachmentConfirmed?'<button id="confirm-paper-attachment">确认当前附着关系</button>':!s.attachTo&&suggestion?`<button id="use-paper-candidate" data-host="${suggestion.id}">采用此坐标候选</button>`:'';
  return`<div class="paper-element-tools">`+field('论文图中的角色',selectControl('paperRole',s.paperRole||'auto',PAPER_ROLES))+
    `<div class="two-col"><button data-move-feature="-1" ${i<=0||project.view.scale!=='schematic'?'disabled':''}>← 向左排列</button><button data-move-feature="1" ${i<0||i===order.length-1||project.view.scale!=='schematic'?'disabled':''}>向右排列 →</button></div><div class="form-note">只改变自由示意的显示顺序，真实比例仍按源坐标。</div>`+
    (['promoter','terminator'].includes(paperRole(f,s))?field('表达盒中的画法',selectControl('paperPlacement',s.paperPlacement||'auto',{auto:'独立标记（默认）',pin:'独立标记',inline:'嵌入主干模块'}),'在论文紧凑图中生效。'):'')+
    (paperIsPin(f,s)?field('标记附着到',selectControl('attachTo',s.attachTo||'',options),status)+action+field('附着位置 · %',numControl('attachPosition',s.attachPosition??50,0,100,1,'feature',!s.attachmentConfirmed||!paperEnabled()),'选择元件即确认附着关系。0% 为左端，100% 为右端；论文示意图中可横向拖动，闪电和红色矩形一起移动。'):'')+`</div>`;
}
// Coordinates provide candidates, never a biological assertion or a saved attachment.
function paperHostCandidates(slot,f){
  const midpoint=(f.segments[0][0]+f.segments[0][1])/2;
  return slot.record.features.filter(g=>g.id!==f.id&&slot.styles[g.id].visible&&!paperIsPin(g,slot.styles[g.id])).map(g=>{
    let distance=Infinity,position=50;
    for(const [a,b] of g.segments){const projected=clamp(midpoint,a,b),d=Math.abs(projected-midpoint);if(d<distance){distance=d;position=(projected-a)/(b-a)*100;}}
    return{id:g.id,label:slot.styles[g.id].label,distance,position};
  }).sort((a,b)=>a.distance-b.distance);
}
function confirmPaperAttachment(id,hostId,position){
  const slot=project.comparison[project.comparison.active],s=slot?.styles[id];
  const host=slot?.record.features.find(f=>f.id===hostId);
  if(!s||!host||hostId===id||paperIsPin(host,slot.styles[hostId]))throw Error('请选择一个基因或区段作为附着元件。');
  remember();s.attachTo=hostId;s.attachmentConfirmed=true;
  if(Number.isFinite(position))s.attachPosition=clamp(position,0,100);
  changed({inspector:true});
}
function paperAttachmentWarnings(){
  if(!paperEnabled())return[];
  const messages=[];
  for(const row of comparisonRowKeys()){
    const r=paperRow(row);if(!r.slot)continue;
    const pending=r.pins.filter(p=>!p.s.attachTo||!p.s.attachmentConfirmed),missing=r.pins.filter(p=>p.unavailable);
    const label=comparisonRowLabel(row);
    if(pending.length)messages.push(`${label}：${pending.length} 个标记的附着关系待确认；点击标记，在右侧选择附着元件。`);
    if(missing.length)messages.push(`${label}：${missing.map(p=>p.s.label).join('、')} 的附着元件已隐藏或不在区间内，标记暂不绘制，保存的关系保留。`);
  }
  return messages;
}
function movableComparisonFeatures(slot){return comparisonOrder(slot.record.features.filter(f=>slot.styles[f.id].visible&&(!paperEnabled()||!paperIsPin(f,slot.styles[f.id]))),slot.styles);}
function paperPinHost(row,id){
  const r=paperGeometry().rows[row],pin=r?.pins.find(p=>p.f.id===id);
  if(!pin||!pin.s.attachmentConfirmed||!r.items.length)return null;
  const host=r.items.find(item=>item.f.id===pin.s.attachTo);
  return host?{row,r,pin,host}:null;
}
function movePaperPin(row,id,x){
  const hit=paperPinHost(row,id);if(!hit)return false;
  const left=hit.r.x(hit.host.a),right=hit.r.x(hit.host.b),span=right-left;
  if(!Number.isFinite(left)||!Number.isFinite(right)||span<=0)return false;
  const slot=project.comparison[row];if(!slot)return false;
  slot.styles[id].attachTo=hit.host.f.id;
  slot.styles[id].attachmentConfirmed=true;
  slot.styles[id].attachPosition=clamp((x-left)/span*100,0,100);
  return true;
}
function moveComparisonFeature(delta){
  if(project.view.layout!=='comparison'||project.view.scale!=='schematic')return;
  const slot=project.comparison[project.comparison.active],order=movableComparisonFeatures(slot),i=order.findIndex(f=>f.id===selectedId),j=i+delta;
  if(i<0||j<0||j>=order.length)return;remember();[order[i],order[j]]=[order[j],order[i]];
  const ids=new Set(order.map(f=>f.id));[...order,...slot.record.features.filter(f=>!ids.has(f.id))].forEach((f,k)=>slot.styles[f.id].displayOrder=k);changed({inspector:true});
}
function stylePaperSlot(slot){
  if(!slot)return;
  const fs=slot.record.features,modules=fs.filter(f=>slot.styles[f.id].visible&&paperRole(f,slot.styles[f.id])==='module');
  for(const f of fs){
    const s=slot.styles[f.id],role=paperRole(f,s);s.paperRole=role;s.paperPlacement='auto';
    s.labelOffsets.comparison={x:0,y:0};s.offset=0;s.bold=true;s.italic=true;s.fontSize=20;s.thickness=30;
    if(role==='auxiliary'||role==='promoter'||(role==='terminator'&&/tef/i.test(f.name)))s.visible=false;
    if(role==='flank5'||role==='flank3'){s.shape='block';s.color='#aaaaaa';s.labelColor='#161616';s.labelPosition='inside';s.length=125;s.thickness=28;}
    else if(role==='module'){s.shape='arrow';s.direction=s.direction||1;s.color=/gfp/i.test(f.name)?'#13ad65':/cherry|rfp/i.test(f.name)?'#cf3435':/pyrg/i.test(f.name)?'#2ba7c2':'#397aca';s.labelColor='#ffffff';s.labelPosition='inside';s.length=modules.length===1?380:175;}
    else{s.labelPosition='outside';s.labelColor='#111111';s.fontSize=17;s.italic=role!=='primer'&&role!=='cut';s.color=role==='terminator'?'#f06a36':'#e51d25';s.length=52;if(role==='primer'){s.shape='primer';s.direction=s.direction||(/(?:[-_ ]r|reverse)$/i.test(f.name)?-1:1);}if(role==='cut')s.shape='site';if(role==='terminator')s.shape='terminator';if(role==='promoter')s.shape='promoter';}
  }
  // Both arms bracket the selected modules in this explicitly schematic preset.
  const rank=f=>paperRole(f,slot.styles[f.id])==='flank5'?-1:paperRole(f,slot.styles[f.id])==='flank3'?1:0;
  [...fs].sort((a,b)=>rank(a)-rank(b)||a.segments[0][0]-b.segments[0][0]).forEach((f,i)=>slot.styles[f.id].displayOrder=i);
}
function applyPaperPreset(){
  remember();const c=project.comparison;c.presentation='paper';c.stylePreset='reference';c.rowGap=50;c.showTitle=false;c.showRowLabels=false;c.showSources=false;c.showFooter=false;c.showAnchor=false;c.shadow=true;
  project.view.scale='schematic';project.view.gap=16;
  for(const row of COMPARISON_ROWS){stylePaperSlot(c[row]);if(row==='before'&&c[row])for(const f of c[row].record.features)if(paperRole(f,c[row].styles[f.id])==='primer')c[row].styles[f.id].visible=false;}
  panel='comparison';renderAll();persist();toast('已应用参考图样式：辅助注释已收起，可勾选恢复；示意顺序与方向可调整。');
}
function paperPresetControls(){const c=project.comparison;return `<div class="paper-preset"><button id="apply-paper-style" class="primary width-full">一键套用参考图样式</button><div class="form-note">灰色同源臂、内部基因名、下方引物、切点闪电。收起上行引物、启动子 / Linker / NLS；可重新勾选或撤销。未知方向的模块用右向示意箭头。</div></div>`+
 field('对照版式',selectControl('presentation',c.presentation||'standard',{standard:'详细注释图',paper:'论文紧凑图'},'comparison'))+
 `<div class="form-field">${checkControl('showTitle',c.showTitle!==false,'显示图标题','comparison')}${checkControl('showRowLabels',c.showRowLabels!==false,'显示编辑前 / 后行名','comparison')}${checkControl('showFooter',c.showFooter!==false,'显示底部比例说明','comparison')}${checkControl('shadow',!!c.shadow,'轻微渐变与阴影（论文图）','comparison')}</div>`;
}
function paperRow(row){
  const slot=project.comparison[row],items=[],pins=[];if(!slot)return{row,slot:null,items,pins,min:0,max:1,anchor:0,anchorValid:false};
  const fs=comparisonOrder(slot.record.features.filter(f=>slot.styles[f.id].visible&&f.segments.some(([a,b])=>a<slot.rangeEnd&&b>slot.rangeStart-1)),slot.styles);
  let cursor=0;
  for(const f of fs){const s=slot.styles[f.id],role=paperRole(f,s);if(paperIsPin(f,s)){pins.push({f,s,role});continue;}items.push({f,s,role,a:cursor,b:cursor+s.length,intervals:[[cursor,cursor+s.length]],lane:0});cursor+=s.length+project.view.gap;}
  const end=items.length?cursor-project.view.gap:1;
  for(const pin of pins){
    const host=items.find(i=>i.f.id===pin.s.attachTo);
    pin.unavailable=!!pin.s.attachTo&&!host;
    if(host)pin.u=host.a+(host.b-host.a)*pin.s.attachPosition/100;
    else if(items.length){
      const midpoint=(pin.f.segments[0][0]+pin.f.segments[0][1])/2;let best=null;
      for(const item of items)for(const [a,b] of item.f.segments){const projected=clamp(midpoint,a,b),distance=Math.abs(projected-midpoint);if(!best||distance<best.distance)best={item,a,b,projected,distance};}
      pin.u=best.item.a+(best.item.b-best.item.a)*(best.projected-best.a)/(best.b-best.a);
    }else pin.u=end/2;
  }
  const anchorItem=items.find(i=>i.f.id===project.comparison[row+'Anchor'])||pins.find(i=>i.f.id===project.comparison[row+'Anchor']);
  return{row,slot,items,pins,min:0,max:end,anchor:anchorItem?(anchorItem.u??(anchorItem.a+anchorItem.b)/2):0,anchorValid:!!anchorItem};
}
function paperGeometry(){
  if(project.comparison.showDonor)return threeRowGeometry(true);
  const rows={before:paperRow('before'),after:paperRow('after')},c=project.comparison;
  const aligned=c.alignment==='anchor'&&rows.before.anchorValid&&rows.after.anchorValid;
  let min=0,max=1;for(const r of Object.values(rows)){r.shift=aligned?-r.anchor:0;min=Math.min(min,r.shift);max=Math.max(max,r.max+r.shift);}
  const left=c.showRowLabels?125:40,width=1060-left,factor=width/(max-min);
  for(const r of Object.values(rows))r.x=u=>left+(u+r.shift-min)*factor;
  return{rows,aligned,anchorX:left-min*factor};
}
function paperDefs(){return `<defs><linearGradient id="paper-sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="white" stop-opacity=".18"/><stop offset=".5" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity=".13"/></linearGradient><filter id="paper-shadow" x="-30%" y="-50%" width="160%" height="210%"><feDropShadow dx="0" dy="2" stdDeviation="1.6" flood-opacity=".24"/></filter></defs>`;}
function paperLabel(item,x,y,exportMode,inside=false,width=180,anchor='middle'){
  const s=item.s;let size=s.fontSize,text=s.label;
  if(inside&&!project.paperOutput.enabled){measurement.font=`${s.bold?'600':'400'} ${size}px ${featureFont(s)}`;size=Math.max(10,Math.min(size,size*Math.max(10,width-18)/Math.max(1,measureRichCharacters(richLabelCharacters(text,s),size,s))));}
  return labelSVG({f:item.f,s:{...s,fontSize:size},x,y,anchor,inside,source:null,lines:inside?singleRichLabel(text,s):wrapFeatureText(text,size,width,s)},exportMode).replace(/ stroke="white"/g,' stroke="none"');
}
function drawPaperRow(r,exportMode){
  const {row,slot,items,pins,x}=r,c=project.comparison;let body='',above=22,below=22;
  if(!slot)return{body:basicText(550,0,`请导入${comparisonRowLabel(row)}文件`,18),above:35,below:35};
  body+=lineEl([[x(0)-10,0],[x(r.max)+10,0]],'#18385f',2.5);
  const bounds=(y,size,lines=1)=>{above=Math.max(above,-y+size+10);below=Math.max(below,y+(lines-1)*size*1.22+10);};
  const group=(item,svg,kind='feature')=>`<g ${exportMode?'':`data-feature="${item.f.id}" ${kind==='pin'?`data-paper-pin="${row}"`:''}`}><title>${esc(item.f.name)} · ${recordCoordinates(item.f)}</title>${svg}</g>`;
  for(const item of items){
    const {s}=item,y=-s.offset,a=x(item.a),b=x(item.b),m=(a+b)/2,dir=s.shape==='block'||item.role==='terminator'?0:s.direction;
    const d=arrowLine(a,b,y,s.thickness,dir);let glyph=pathEl(d,s.color);
    if(c.shadow)glyph+=pathEl(d,'url(#paper-sheen)');
    body+=group(item,`<g ${c.shadow?'filter="url(#paper-shadow)"':''}>${glyph}</g>`);
    const inside=s.labelPosition==='inside',yy=inside?y+s.fontSize*.32:y-s.thickness/2-10;
    if(s.labelVisible){body+=paperLabel(item,m-(dir===1?4:dir===-1?-4:0),yy,exportMode,inside,b-a);bounds(yy+s.labelOffsets.comparison.y,s.fontSize);}
    above=Math.max(above,-y+s.thickness/2+8);below=Math.max(below,y+s.thickness/2+8);
    if(!exportMode&&c.active===row&&selectedId===item.f.id)body+=lineEl([[a,y+s.thickness/2+6],[b,y+s.thickness/2+6]],'#2869dc',1.2,'data-selection="true" stroke-dasharray="3 4"');
  }
  const levels={top:[],bottom:[]};
  for(const pin of pins){
    if(pin.unavailable)continue;
    const {s,role}=pin,xx=x(pin.u),bottom=role==='primer',list=bottom?levels.bottom:levels.top;
    measurement.font=`600 ${s.fontSize}px ${featureFont(s)}`;
    const lines=wrapFeatureText(s.label,s.fontSize,220,s),w=Math.max(60,...lines.map((_,i)=>measureFeatureLine(lines,i,s)));
    let lane=0;while(list[lane]?.some(([a,b])=>xx-w/2<b+8&&a<xx+w/2+8))lane++;
    (list[lane]||=[]).push([xx-w/2,xx+w/2]);
    const y=bottom?31+lane*48:-30-lane*52,off=-s.offset;
    let glyph='',labelY=bottom?y+20+off:y-10+off,labelX=xx,anchor='middle';
    if(role==='primer')glyph=pathEl(arrowLine(xx-s.length/2,xx+s.length/2,y+off,5,s.direction),s.color);
    else if(role==='cut'){
      glyph=`<rect x="${xx-4}" y="${-15+off}" width="8" height="30" fill="${s.color}"/>`+pathEl(poly([[xx-10,y-20+off],[xx-3,y-24+off],[xx+6,y-7+off],[xx+2,y-7+off],[xx+6,y+3+off],[xx-5,y-11+off],[xx-1,y-11+off]]),s.color);
      labelX=xx+14;labelY=y-12+off;anchor='start';
    }else if(role==='terminator')glyph=lineEl([[xx,off],[xx,y+off]],s.color,2.7)+lineEl([[xx-25,y+off],[xx+25,y+off]],s.color,3);
    else{glyph=lineEl([[xx,off],[xx,y+off],[xx+30*(s.direction===-1?-1:1),y+off]],s.color,2.7);glyph+=pathEl(arrowLine(xx+(s.direction===-1?-30:18),xx+(s.direction===-1?-18:30),y+off,9,s.direction||1),s.color);}
    if(!exportMode)glyph=`<rect x="${xx-14}" y="${Math.min(-15+off,y-26+off)}" width="28" height="${Math.max(15+off,y+10+off)-Math.min(-15+off,y-26+off)}" fill="transparent"/>`+glyph;
    body+=group(pin,glyph,'pin');
    if(s.labelVisible){body+=paperLabel(pin,labelX,labelY,exportMode,false,220,anchor);bounds(labelY+s.labelOffsets.comparison.y,s.fontSize,lines.length);}
    above=Math.max(above,bottom?0:-y+28-off);below=Math.max(below,bottom?y+8+off:0);
  }
  if(c.showSources){const y=below+22;body+=basicText(x(0),y,`${slot.record.sourceFile} · ${fmt(slot.rangeStart)}–${fmt(slot.rangeEnd)} bp`,c.sourceFontSize,'#8290a0','start');below=y+c.sourceFontSize;}
  if(!items.length&&!pins.length)body+=basicText(550,-15,'当前区间内未勾选元件',15);
  return{body,above,below};
}
function buildPaperSVG(exportMode=false){
  if(project.comparison.showDonor)return buildThreeRowSVG(exportMode);
  const c=project.comparison,g=paperGeometry(),a=drawPaperRow(g.rows.before,exportMode),b=drawPaperRow(g.rows.after,exportMode);
  const titleSpace=c.showTitle?45:0,ay=titleSpace+16+a.above,by=ay+a.below+c.rowGap+b.above,H=Math.ceil(by+b.below+16+(c.showFooter?25:0));
  let content=paperDefs();if(project.view.whiteBackground)content+=`<rect width="1100" height="${H}" fill="white"/>`;
  if(c.showTitle)content+=basicText(550,30,c.title,project.view.titleSize,'#222','middle','font-weight="600"');
  if(g.aligned&&c.showAnchor)content+=lineEl([[g.anchorX,ay],[g.anchorX,by]],'#b5c7df',1,'stroke-dasharray="4 5"');
  for(const [row,r,y]of[['before',a,ay],['after',b,by]])content+=`<g transform="translate(0 ${y})" ${exportMode?'':`data-row="${row}"`}>${c.showRowLabels?basicText(8,6,c[row+'Label'],c.rowLabelSize,'#333','start'):''}${r.body}</g>`;
  if(c.before&&c.after&&c.showArrow){const x=40+1020*c.arrowPosition/100,y=ay+a.below+c.rowGap/2;const d=poly([[x-10,y-13],[x,y-7],[x+10,y-13],[x+10,y+1],[x+19,y+1],[x,y+13],[x-19,y+1],[x-10,y+1]]);content+=`<g ${c.shadow?'filter="url(#paper-shadow)"':''}>${pathEl(d,c.arrowColor)}${c.shadow?pathEl(d,'url(#paper-sheen)'):''}</g>`+basicText(x+36,y+6,c.relation,c.relationFontSize,'#111','start','font-weight="700"');}
  if(c.showFooter)content+=basicText(550,H-8,'Schematic · not to scale',c.footerFontSize,'#8795a6');
  return`<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="${H}" viewBox="0 0 1100 ${H}" font-family="${esc(project.view.fontFamily)}" role="img" aria-label="论文式编辑前后示意图"><title>${esc(c.title)}</title><desc>自由示意图，不按 bp 比例；显示顺序、箭头方向和标记位置可由用户设置，原始坐标另存于项目。</desc>${content}</svg>`;
}
