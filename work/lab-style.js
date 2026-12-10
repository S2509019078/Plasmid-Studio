/* Rule-based visual themes, following DNA Features Viewer's translator model.
 * Colors approximate user-supplied screenshots. They are not biological calls.
 */
const LAB_ROLES={auto:'按源注释初选',gene:'基因 / 核酸酶',expression:'表达模块 / 筛选标记 / RNA',promoter:'启动子',terminator:'终止子',origin:'复制起点 / 载体骨架',flank:'同源臂',auxiliary:'辅助元件',cut:'切点',primer:'引物'};
const LAB_PALETTE={gene:'#347BB9',expression:'#27AAC1',promoter:'#96BF45',terminator:'#F29128',origin:'#75539A',flank:'#347BB9',auxiliary:'#9172AC',cut:'#DC202B',primer:'#DC202B'};
const LAB_PRESETS={classic:'课题组 · 经典渐变',flat:'课题组 · 清爽平面'};
function defaultLabStyle(){return{preset:'classic',palette:{...LAB_PALETTE},inlineRegulators:true,resetLengths:false};}
function validateLabStyle(input){
  const out=defaultLabStyle();if(!input||typeof input!=='object')return out;
  if(Object.hasOwn(LAB_PRESETS,input.preset))out.preset=input.preset;
  for(const role of Object.keys(LAB_PALETTE))if(/^#[0-9a-f]{6}$/i.test(input.palette?.[role]))out.palette[role]=input.palette[role];
  for(const key of ['inlineRegulators','resetLengths'])if(typeof input[key]==='boolean')out[key]=input[key];
  return out;
}
function labRole(f,s){
  if(s.labRole&&s.labRole!=='auto'&&Object.hasOwn(LAB_ROLES,s.labRole))return s.labRole;
  // Respect an explicitly assigned drawing role; names are only a fallback.
  if(['primer','cut','promoter','terminator','auxiliary'].includes(s.paperRole))return s.paperRole;
  if(['flank5','flank3'].includes(s.paperRole))return'flank';
  const n=f.name.toLowerCase();
  if(f.type==='primer_bind'||/(?:^|[-_ ])(?:f|r|forward|reverse)$/.test(n))return'primer';
  if(/cleavage|cut.?site|切点|靶点|_s_\d+/.test(n))return'cut';
  if(/同源臂|homology|flank/.test(n))return'flank';
  if(f.type==='promoter'||/promoter/.test(n)||/^p(?:trpc|pyr|tef|gla|hu6|yu6|anu6)/.test(n))return'promoter';
  if(f.type==='terminator'||/terminator/.test(n)||/^t(?:trpc|pyr|tef|gla)/.test(n))return'terminator';
  if(/linker|nls/.test(n))return'auxiliary';
  if(f.type==='rep_origin'||/^(?:ori|puc)(?:\b|\d)|replication origin/.test(n))return'origin';
  if(/gfp|rfp|mcherry|hph|pyrg|amds|ampr|kanr|kmr|sgfp|sgrna|grna/.test(n)||['ncRNA','misc_RNA','tRNA','rRNA'].includes(f.type))return'expression';
  return'gene';
}
function styleLabFeature(f,s,layout,config){
  const role=labRole(f,s),circle=layout==='circular',inline=config.inlineRegulators;
  s.color=config.palette[role];s.bold=true;s.italic=['gene','expression','promoter','terminator','flank'].includes(role);
  s.fontSize=circle?16:['cut','primer','promoter','terminator'].includes(role)?16:18;
  s.thickness=circle?23:26;s.labelColor='#161616';
  s.labelPosition=circle||['gene','origin','auxiliary','cut','primer'].includes(role)?'outside':'inside';
  const lengths={gene:190,expression:155,promoter:62,terminator:58,origin:145,flank:110,auxiliary:38,cut:45,primer:48};
  if(config.resetLengths)s.length=lengths[role];
  if(role==='cut'){s.shape='site';s.paperRole='cut';}
  else if(role==='primer'){s.shape='primer';s.paperRole='primer';}
  else if(role==='promoter'||role==='terminator'){
    s.paperRole=role;s.paperPlacement=inline?'inline':'pin';
    s.shape=inline?(role==='promoter'?'arrow':'block'):role;
    if(!inline)s.labelPosition='outside';
  }else{
    s.shape=['flank','auxiliary'].includes(role)?'block':'arrow';
    if(role==='flank')s.paperRole=['flank5','flank3'].includes(s.paperRole)?s.paperRole:paperRole(f,{paperRole:'auto'});
    else s.paperRole=role==='auxiliary'?'auxiliary':'module';
  }
  // Visibility, direction, attachments, ordering, names and label drags stay intact.
}
function applyLabStyle(preset,options={}){
  if(!Object.hasOwn(LAB_PRESETS,preset))throw Error('请选择有效的课题组风格。');
  const slots=project.view.layout==='comparison'?COMPARISON_ROWS.map(row=>project.comparison[row]).filter(Boolean):[{record:project.record,styles:project.styles}];
  if(!slots.some(slot=>slot.record.features.length))throw Error('先导入图谱文件，再套用风格。');
  const config=validateLabStyle({...project.labStyle,...options,preset,palette:{...project.labStyle.palette,...options.palette}});
  remember();project.labStyle=config;let count=0;
  for(const slot of slots)for(const f of slot.record.features){styleLabFeature(f,slot.styles[f.id],project.view.layout,config);count++;}
  const v=project.view;v.whiteBackground=true;v.backboneColor='#173D66';v.backboneWidth=2;v.featureShading=preset==='classic';
  if(config.resetLengths)v.gap=project.view.layout==='circular'?5:8;
  if(v.layout==='comparison'){
    const c=project.comparison;c.presentation='paper';c.stylePreset='lab';c.shadow=preset==='classic';c.rowGap=55;c.arrowColor=config.palette.gene;
    c.showTitle=false;c.showRowLabels=false;c.showSources=false;c.showFooter=false;
  }
  renderAll();persist();return count;
}
function labRoleControl(f,s){
  return field('课题组配色角色',selectControl('labRole',s.labRole||'auto',LAB_ROLES),`当前分类：${esc(LAB_ROLES[labRole(f,s)])}。分类用于绘图；在“课题组风格”中套用配色。`);
}
function renderLabInspector(){
  const config=project.labStyle,comparison=project.view.layout==='comparison';
  $('inspector').innerHTML=`<div class="inspector-title">课题组风格</div><div class="inspector-meta">根据提供的论文图提取近似配色。作用于${comparison?'已导入的对照各行':'当前质粒 / 线性图'}，可一次撤销。</div>`+
    `<div class="lab-preset-buttons">${Object.entries(LAB_PRESETS).map(([id,name])=>`<button class="${config.preset===id?'primary':''}" data-apply-lab="${id}">${name}</button>`).join('')}</div>`+
    `<p class="form-note">经典版在线性 / 对照图中使用轻微渐变；平面版使用纯色。环形图均为清晰色带。</p>`+
    `<label class="check-label"><input id="lab-inline" type="checkbox" ${config.inlineRegulators?'checked':''}>启动子 / 终止子放入主干表达盒</label>`+
    `<label class="check-label"><input id="lab-lengths" type="checkbox" ${config.resetLengths?'checked':''}>同时套用推荐显示长度与间距</label>`+
    `<p class="form-note">沿用当前勾选、方向和标记附着。自由示意使用紧凑布局；真实比例模式保留源坐标比例。</p><div class="divider"></div>`+
    Object.keys(LAB_PALETTE).map(role=>`<div class="lab-color-row"><label for="lab-color-${role}">${esc(LAB_ROLES[role])}</label><input type="color" id="lab-color-${role}" data-lab-color="${role}" value="${config.palette[role]}" aria-label="${esc(LAB_ROLES[role])}配色"></div>`).join('')+
    `<p class="form-note">调整颜色或选项后，点击上方风格按钮套用并保存到项目。每个元件的颜色、长度仍可单独修改。</p><div class="two-col"><button id="save-lab-palette">保存风格文件</button><button id="load-lab-palette">载入风格文件</button></div><button id="reset-lab-palette" class="quiet reset-link">恢复截图参考配色</button>`;
}
function readLabForm(){
  const palette={...project.labStyle.palette};
  for(const el of $('inspector').querySelectorAll('[data-lab-color]'))if(Object.hasOwn(palette,el.dataset.labColor))palette[el.dataset.labColor]=el.value;
  return validateLabStyle({...project.labStyle,palette,inlineRegulators:$('lab-inline').checked,resetLengths:$('lab-lengths').checked});
}
function parseLabStyleFile(input){
  if(input?.format!=='plasmid-studio-lab-style'||input.version!==1||!input.style||typeof input.style!=='object')throw Error('请选择课题组风格 JSON 文件。');
  if(!Object.hasOwn(LAB_PRESETS,input.style.preset))throw Error('风格类型无效。');
  for(const key of Object.keys(LAB_PALETTE))if(!/^#[0-9a-f]{6}$/i.test(input.style.palette?.[key]))throw Error('风格文件的配色不完整或无效。');
  return validateLabStyle(input.style);
}
function initLabStyle(){
  $('lab-style-btn').onclick=()=>{panel='lab';renderInspector();};
  $('inspector').addEventListener('click',e=>{
    const apply=e.target.closest('[data-apply-lab]');
    if(apply){try{const count=applyLabStyle(apply.dataset.applyLab,readLabForm());toast(`已套用课题组风格到 ${count} 个元件，可撤销。`);}catch(err){toast(err.message);}return;}
    if(e.target.closest('#save-lab-palette')){const style=readLabForm();download(new Blob([JSON.stringify({format:'plasmid-studio-lab-style',version:1,style},null,2)],{type:'application/json'}),'课题组风格.lab-style.json');toast('已发起风格文件下载。');}
    if(e.target.closest('#load-lab-palette'))$('lab-style-input').click();
    if(e.target.closest('#reset-lab-palette')){remember();project.labStyle.palette={...LAB_PALETTE};renderInspector();persist();toast('参考配色已恢复，点击风格按钮套用。');}
  });
  $('lab-style-input').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>32768)throw Error('风格文件过大。');const config=parseLabStyleFile(JSON.parse(await file.text()));remember();project.labStyle=config;panel='lab';renderInspector();persist();toast('风格已载入，点击风格按钮应用到图谱。');}catch(err){toast(err.message);}finally{e.target.value='';}};
}
