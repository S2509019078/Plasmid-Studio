/* Physical output sizes: SVG viewBox units -> mm/pt; PNG pHYs -> pixels/metre.
 * References: W3C SVG 2 coordinates; W3C PNG 3 physical pixel dimensions.
 * These are editable examples, not journal-specific submission rules. */
const FONT_CHOICES={
 'Arial, Helvetica, sans-serif':'Arial','Helvetica, Arial, sans-serif':'Helvetica',
 'Times New Roman, serif':'Times New Roman','Georgia, Times New Roman, serif':'Georgia',
 'Calibri, Arial, sans-serif':'Calibri','Cambria, Georgia, serif':'Cambria',
 'Courier New, monospace':'Courier New',
 'PingFang SC, Microsoft YaHei, sans-serif':'苹方 / 微软雅黑',
 'Songti SC, SimSun, serif':'宋体','Heiti SC, SimHei, sans-serif':'黑体'};
function validFontFamily(value,inherit=false){return typeof value==='string'&&((inherit&&value==='')||(value.trim().length>0&&value.length<=160&&/^[\p{L}\p{N}\s,'"._-]+$/u.test(value)));}
function featureFont(s){return s.fontFamily||project.view.fontFamily;}
function fontControls(value,scope,inherit=false){const choices={...(inherit?{'':'继承全图字体'}:{}),...FONT_CHOICES};if(value&&!Object.hasOwn(choices,value))choices[value]=value;return field(inherit?'元件字体':'全图默认字体',selectControl('fontFamily',value,choices,scope))+field('自定义字体名称',textControl('fontFamily',value,scope),'使用此设备已安装的字体；未安装时可能替换为备用字体。');}
function wrapFeatureText(text,size,width,s){return wrapRichFeatureText(text,size,width,s);}
function defaultPaperOutput(){return{enabled:false,widthMm:85,dpi:600,minFontPt:7};}
function validatePaperOutput(input){
  if(input==null)return defaultPaperOutput();
  if(typeof input!=='object'||Array.isArray(input))throw Error('论文输出设置无效。');
  const out=defaultPaperOutput();
  if(typeof input.enabled==='boolean')out.enabled=input.enabled;
  for(const[key,min,max]of[['widthMm',30,300],['dpi',72,1200],['minFontPt',3,18]]){
    if(input[key]==null)continue;
    if(!Number.isFinite(input[key])||input[key]<min||input[key]>max)throw Error('论文输出参数超出范围：'+key);
    out[key]=input[key];
  }
  out.dpi=Math.round(out.dpi);return out;
}
function paperSVGBox(markup){
  const tag=markup.match(/<svg\b[^>]*>/)?.[0],box=tag?.match(/\bviewBox="([^"]+)"/)?.[1].trim().split(/[\s,]+/).map(Number);
  if(!box||box.length!==4||!box.every(Number.isFinite)||box[2]<=0||box[3]<=0)throw Error('导出画板尺寸无效。');
  return{x:box[0],y:box[1],width:box[2],height:box[3]};
}
function paperOutputPlan(markup,settings=project.paperOutput,scale=project.view.pngScale){
  const s=validatePaperOutput(settings),box=paperSVGBox(markup);
  const tag=markup.match(/<svg\b[^>]*>/)[0];
  const widthPx=s.enabled?Math.round(s.widthMm*s.dpi/25.4):Math.floor(Number(tag.match(/\bwidth="([^"]+)"/)?.[1])*scale);
  const heightPx=s.enabled?Math.round(widthPx*box.height/box.width):Math.floor(Number(tag.match(/\bheight="([^"]+)"/)?.[1])*scale);
  if(!Number.isFinite(widthPx)||!Number.isFinite(heightPx)||widthPx<1||heightPx<1)throw Error('PNG 输出尺寸无效。');
  const widthMm=s.widthMm,heightMm=widthMm*box.height/box.width;
  const texts=[...markup.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)].flatMap(m=>{
    const units=Number(m[1].match(/\bfont-size="([\d.]+)"/)?.[1]);
    return units>0?[{pt:units*widthMm/box.width*72/25.4,label:m[2].replace(/<[^>]*>/g,'').slice(0,70)}]:[];
  });
  return{...box,widthMm,heightMm,widthPx,heightPx,dpi:s.dpi,texts,
    smallTexts:texts.filter(t=>t.pt<s.minFontPt-.01),
    minTextPt:texts.length?Math.min(...texts.map(t=>t.pt)):null,
    rasterTooLarge:widthPx>16000||heightPx>16000||widthPx*heightPx>60000000};
}
function paperPhysicalSVG(markup,settings=project.paperOutput){
  const s=validatePaperOutput(settings);if(!s.enabled)return markup;
  const p=paperOutputPlan(markup,s);
  return markup.replace(/<svg\b[^>]*>/,tag=>tag.replace(/\bwidth="[^"]*"/,`width="${p.widthMm}mm"`).replace(/\bheight="[^"]*"/,`height="${Number(p.heightMm.toFixed(6))}mm"`));
}
function setPaperOutput(changes){
  const next=validatePaperOutput({...project.paperOutput,...changes});
  if(JSON.stringify(next)===JSON.stringify(project.paperOutput))return;
  remember();project.paperOutput=next;persist();renderInspector();
}
function comparisonFontControls(){const c=project.comparison;return '<details><summary>关系、行名与辅助文字字号</summary>'+[['relationFontSize','关系文字'],['rowLabelSize','行名'],['sourceFontSize','文件名与区间'],['footerFontSize','底部说明']].map(([key,label])=>field(label+'字号',numControl(key,c[key],1,120,1,'comparison'))+printFontControl({fontSize:c[key]},'print-'+key)).join('')+'</details>';}
function currentPrintBox(){return paperSVGBox(typeof document.body.append==='function'?exportCanvasMarkup():buildSVG(true));}
function printFontControl(style,scope='print-font'){
  if(!project.paperOutput.enabled)return'';
  const width=currentPrintBox().width;
  const points=style.fontSize*project.paperOutput.widthMm/width*72/25.4;
  return field(scope==='print-title'?'印刷标题字号 · pt':scope==='print-font'?'印刷标签字号 · pt':'印刷字号 · pt',numControl('fontSize',Number(points.toFixed(2)),3,36,.5,scope),
    '按当前画板换算；文字或画板重排后，在“论文尺寸”中检查实际输出字号。');
}
function applyPrintFont(el){
  const points=Number(el.value);if(el.value===''||!Number.isFinite(points)||points<3||points>36){toast('印刷字号请输入 3–36 pt。');return;}
  const targetScope=el.dataset.scope,title=targetScope==='print-title',key=targetScope.slice(6),comparison=['relationFontSize','rowLabelSize','sourceFontSize','footerFontSize'].includes(key),style=title?project.view:comparison?project.comparison:activeStyles()[selectedId];if(!style||!project.paperOutput.enabled)return;
  const prop=title?'titleSize':comparison?key:'fontSize',original=style[prop];let final=original;
  try{
    for(let i=0;i<8;i++){
      const units=points*25.4/72*currentPrintBox().width/project.paperOutput.widthMm;
      if(units<1||units>120)throw Error('此字号超出当前版式范围；请调整输出宽度。');
      style[prop]=units;
      const actual=units*project.paperOutput.widthMm/currentPrintBox().width*72/25.4;
      if(Math.abs(actual-points)<.02){final=units;break;}
      if(i===7)throw Error('文字使画板持续扩展，无法达到此字号。请先缩短标签或增加图宽。');
    }
  }catch(error){style[prop]=original;toast(error.message);return;}
  style[prop]=original;remember();style[prop]=final;changed({inspector:true});
}
function pngCRC(bytes){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return(crc^0xffffffff)>>>0;}
function pngChunk(name,data){const bytes=new Uint8Array(data.length+12),view=new DataView(bytes.buffer);view.setUint32(0,data.length);bytes.set([...name].map(c=>c.charCodeAt(0)),4);bytes.set(data,8);view.setUint32(data.length+8,pngCRC(bytes.subarray(4,data.length+8)));return bytes;}
function pngWithDPI(bytes,dpi){
  if(!Number.isFinite(dpi)||dpi<72||dpi>1200)throw Error('PNG 分辨率超出范围。');
  if(bytes.length<33||![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))throw Error('PNG 数据无效。');
  const parts=[bytes.subarray(0,8)],data=new Uint8Array(9),view=new DataView(data.buffer),ppm=Math.round(dpi/.0254);view.setUint32(0,ppm);view.setUint32(4,ppm);data[8]=1;
  let cursor=8,seenHeader=false,ended=false;
  while(cursor<bytes.length){
    if(cursor+12>bytes.length)throw Error('PNG 数据不完整。');
    const length=new DataView(bytes.buffer,bytes.byteOffset+cursor,4).getUint32(0),end=cursor+length+12;
    if(end>bytes.length)throw Error('PNG 数据不完整。');
    const name=String.fromCharCode(...bytes.subarray(cursor+4,cursor+8));
    if(!seenHeader&&name!=='IHDR')throw Error('PNG 缺少图像头。');
    if(name!=='pHYs')parts.push(bytes.subarray(cursor,end));
    if(name==='IHDR'){if(seenHeader)throw Error('PNG 图像头重复。');seenHeader=true;parts.push(pngChunk('pHYs',data));}
    cursor=end;if(name==='IEND'){ended=true;break;}
  }
  if(!ended||cursor!==bytes.length)throw Error('PNG 结尾无效。');
  const result=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const part of parts){result.set(part,offset);offset+=part.length;}return result;
}
function renderPaperOutputSummary(){
  const status=$('paper-output-summary');try{
    const settings=project.paperOutput,markup=exportCanvasMarkup(),p=paperOutputPlan(markup,settings);
    const unit=settings.enabled?`${p.widthMm} × ${p.heightMm.toFixed(2)} mm`:'当前使用屏幕像素模式';
    status.innerHTML=`<strong>${esc(unit)}</strong><p>PNG：${p.widthPx} × ${p.heightPx} px${settings.enabled?' · '+p.dpi+' dpi':''}</p>`+
      (settings.enabled?`<p>最小正文 / 标签：${p.minTextPt==null?'无可见文字':p.minTextPt.toFixed(2)+' pt'}（不含上下标）</p>`:'')+
      (settings.enabled&&p.smallTexts.length?`<p class="paper-output-warning">${p.smallTexts.length} 处小于 ${settings.minFontPt} pt。请调整标签字号或输出宽度。</p><ul>${p.smallTexts.slice(0,5).map(t=>`<li>${esc(t.label)} · ${t.pt.toFixed(2)} pt</li>`).join('')}</ul>`:'')+
      (p.rasterTooLarge?'<p class="paper-output-warning">PNG 超过当前画布输出上限，请降低宽度或分辨率；SVG 仍可导出。</p>':'');
  }catch(error){status.textContent=error.message;}
}
function openPaperOutput(){
  closeExport();const s=project.paperOutput;
  $('paper-output-enabled').checked=s.enabled;$('paper-width-mm').value=s.widthMm;$('paper-dpi').value=s.dpi;$('paper-min-font').value=s.minFontPt;
  $('paper-output-error').textContent='';$('paper-output-dialog').showModal();renderPaperOutputSummary();
}
function paperPrintStyle(markup){
  if(!project.paperOutput.enabled)return'';
  const p=paperOutputPlan(markup);
  return`@media print{.drawing{display:block!important;min-height:0!important}.drawing>svg{width:${p.widthMm}mm!important;height:${p.heightMm}mm!important;min-height:0!important;max-height:none!important}@page{size:${p.widthMm}mm ${p.heightMm}mm;margin:0}}`;
}
function initPaperOutput(){
  $('paper-output-btn').onclick=openPaperOutput;
  $('inspector').addEventListener('click',e=>{if(e.target.closest('#paper-output-settings'))openPaperOutput();});
  $('paper-output-close').onclick=()=>$('paper-output-dialog').close();
  $('paper-output-dialog').addEventListener('change',()=>{
    try{setPaperOutput({enabled:$('paper-output-enabled').checked,widthMm:Number($('paper-width-mm').value),dpi:Number($('paper-dpi').value),minFontPt:Number($('paper-min-font').value)});$('paper-output-error').textContent='';renderPaperOutputSummary();}
    catch(error){$('paper-output-error').textContent=error.message;}
  });
  for(const[id,width]of[['paper-single-column',85],['paper-double-column',180]])$(id).onclick=()=>{
    setPaperOutput({enabled:true,widthMm:width});$('paper-output-enabled').checked=true;$('paper-width-mm').value=width;$('paper-dpi').value=project.paperOutput.dpi;$('paper-min-font').value=project.paperOutput.minFontPt;$('paper-output-error').textContent='';renderPaperOutputSummary();
  };
  $('paper-refresh-summary').onclick=renderPaperOutputSummary;
}
