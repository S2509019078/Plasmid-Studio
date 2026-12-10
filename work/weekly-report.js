'use strict';

const WEEKLY_REPORT_KEY = 'plasmid-studio-weekly-reports-v1';
const WEEKLY_REPORT_LIMIT = 40;
const WEEKLY_REPORT_STORAGE_LIMIT = 1800000;
const WEEKLY_REPORT_SVG_LIMIT = 300000;
const WEEKLY_SVG_NS = 'http://www.w3.org/2000/svg';
const WEEKLY_SVG_ELEMENTS = new Set([
  'svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan',
  'title','desc','defs','linearGradient','radialGradient','stop','clipPath','mask','filter',
  'feGaussianBlur','feOffset','feMerge','feMergeNode','marker','pattern'
]);
const WEEKLY_SVG_ATTRIBUTES = new Set([
  'xmlns','viewbox','width','height','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry',
  'd','points','transform','fill','fill-rule','fill-opacity','stroke','stroke-width',
  'stroke-linecap','stroke-linejoin','stroke-dasharray','stroke-dashoffset','stroke-opacity',
  'stroke-miterlimit','opacity','font-family','font-size','font-weight','font-style',
  'text-anchor','dominant-baseline','alignment-baseline','letter-spacing','offset',
  'stop-color','stop-opacity','gradientunits','gradienttransform','spreadmethod','id',
  'clip-path','clippathunits','mask','filter','marker-start','marker-mid','marker-end',
  'preserveaspectratio','role','aria-label','stddeviation','dx','dy','in','in2','result',
  'mode','flood-color','flood-opacity'
]);

let weeklyArchive = { format: 'plasmid-studio-weekly-reports', version: 1, activeId: '', reports: [] };
let weeklySaveTimer = null;
let weeklyLoadWarning = '';
let weeklyStorageLocked = false;

function weeklyId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function weeklyDateValue(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function weeklyWeekRange(date = new Date()) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  return { start: weeklyDateValue(monday), end: weeklyDateValue(sunday) };
}

function weeklyProjectName() {
  const current = MapStudio.getProject();
  return current.view.layout === 'comparison'
    ? current.comparison.title || current.record.name
    : current.view.title || current.record.name;
}

function weeklyDefaultReport(range = weeklyWeekRange()) {
  return {
    id: weeklyId(),
    title: `实验周报 ${range.start}`,
    lab: '',
    project: weeklyProjectName(),
    weekStart: range.start,
    weekEnd: range.end,
    objective: '',
    entries: [],
    summary: '',
    results: '',
    blockers: '',
    nextWeek: '',
    milestones: '',
    figureCaption: '',
    figureSvg: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function validWeeklyDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function sanitizeWeeklySvg(source) {
  if (typeof source !== 'string' || !source.trim()) return '';
  if (source.length > WEEKLY_REPORT_SVG_LIMIT) throw Error('图谱内容过大，请先简化显示内容后再附加。');
  const xml = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (xml.querySelector('parsererror')) throw Error('图谱 SVG 格式无效，未保存附图。');
  const root = xml.documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== WEEKLY_SVG_NS) {
    throw Error('当前绘图不是有效的 SVG 图谱。');
  }
  const clean = node => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 1) {
        if (child.namespaceURI !== WEEKLY_SVG_NS || !WEEKLY_SVG_ELEMENTS.has(child.localName)) {
          child.remove();
          continue;
        }
        clean(child);
      } else if (child.nodeType !== 3) {
        child.remove();
      }
    }
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      const safeReference = /^url\(#[-\w.]+\)$/i.test(value);
      if (!WEEKLY_SVG_ATTRIBUTES.has(name) ||
          (name !== 'xmlns' && /(?:javascript:|https?:|data:)/i.test(value)) ||
          (/url\(/i.test(value) && !safeReference)) {
        node.removeAttribute(attribute.name);
      }
    }
  };
  clean(root);
  return new XMLSerializer().serializeToString(root);
}

function normalizeWeeklyReport(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('周报文件内容格式无效。');
  const limitText = (value, limit) => String(value ?? '').slice(0, limit);
  const entries = Array.isArray(input.entries) ? input.entries.map(entry => ({
    date: validWeeklyDate(entry?.date) ? entry.date : '',
    category: ['实验','数据分析','构建','设计','讨论','写作','其他'].includes(entry?.category) ? entry.category : '实验',
    status: ['done','doing','blocked'].includes(entry?.status) ? entry.status : 'doing',
    title: limitText(entry?.title, 200),
    detail: limitText(entry?.detail, 2000)
  })) : [];
  return {
    id: /^[\w-]{1,80}$/.test(String(input.id || '')) ? String(input.id) : weeklyId(),
    title: limitText(input.title, 200),
    lab: limitText(input.lab, 200),
    project: limitText(input.project, 300),
    weekStart: validWeeklyDate(input.weekStart) ? input.weekStart : '',
    weekEnd: validWeeklyDate(input.weekEnd) ? input.weekEnd : '',
    objective: limitText(input.objective, 4000),
    entries,
    summary: limitText(input.summary, 6000),
    results: limitText(input.results, 6000),
    blockers: limitText(input.blockers, 4000),
    nextWeek: limitText(input.nextWeek, 4000),
    milestones: limitText(input.milestones, 3000),
    figureCaption: limitText(input.figureCaption, 500),
    figureSvg: sanitizeWeeklySvg(input.figureSvg || ''),
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : new Date().toISOString()
  };
}

function loadWeeklyArchive() {
  let saved;
  try {
    saved = localStorage.getItem(WEEKLY_REPORT_KEY);
  } catch (error) {
    weeklyLoadWarning = `浏览器拒绝读取本地周报存档：${error.message}`;
    weeklyStorageLocked = true;
    weeklyArchive.reports = [weeklyDefaultReport()];
    weeklyArchive.activeId = weeklyArchive.reports[0].id;
    return;
  }
  if (!saved) {
    weeklyArchive.reports = [weeklyDefaultReport()];
    weeklyArchive.activeId = weeklyArchive.reports[0].id;
    return;
  }
  try {
    const parsed = JSON.parse(saved);
    if (parsed?.format !== 'plasmid-studio-weekly-reports' || parsed.version !== 1 ||
        !Array.isArray(parsed.reports) || parsed.reports.length > WEEKLY_REPORT_LIMIT) {
      throw Error('周报存档版本或结构不受支持。');
    }
    weeklyArchive.reports = parsed.reports.map(normalizeWeeklyReport);
    weeklyArchive.activeId = weeklyArchive.reports.some(r => r.id === parsed.activeId)
      ? parsed.activeId
      : weeklyArchive.reports[0]?.id || '';
    if (!weeklyArchive.reports.length) {
      weeklyArchive.reports = [weeklyDefaultReport()];
      weeklyArchive.activeId = weeklyArchive.reports[0].id;
    }
  } catch (error) {
    weeklyLoadWarning = `本地周报存档无法读取，未覆盖原数据：${error.message}`;
    weeklyStorageLocked = true;
    weeklyArchive.reports = [weeklyDefaultReport()];
    weeklyArchive.activeId = weeklyArchive.reports[0].id;
  }
}

function weeklyCurrent() {
  return weeklyArchive.reports.find(report => report.id === weeklyArchive.activeId) || weeklyArchive.reports[0];
}

function weeklyStatus(message, isError = false) {
  const status = document.getElementById('weekly-save-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', isError);
}

function persistWeeklyArchive() {
  clearTimeout(weeklySaveTimer);
  weeklySaveTimer = null;
  if (weeklyStorageLocked) {
    weeklyStatus('本地旧档案无法读取；导出当前周报，或明确点击“新建周报”后再开始新档案。', true);
    return false;
  }
  try {
    const serialized = JSON.stringify(weeklyArchive);
    if (serialized.length > WEEKLY_REPORT_STORAGE_LIMIT) {
      throw Error('周报档案超过本地存储上限；请导出单份周报 JSON 并删除旧档案。');
    }
    localStorage.setItem(WEEKLY_REPORT_KEY, serialized);
    weeklyLoadWarning = '';
    weeklyStatus('已保存在此浏览器；可导出 JSON 转移到其他电脑。');
    return true;
  } catch (error) {
    weeklyStatus(`周报未能自动保存：${error.message}`, true);
    return false;
  }
}

function queueWeeklySave() {
  clearTimeout(weeklySaveTimer);
  weeklyStatus('正在保存周报…');
  weeklySaveTimer = setTimeout(persistWeeklyArchive, 220);
}

function weeklyHtmlText(value, empty = '待补充') {
  const text = String(value || '').trim();
  return text ? esc(text).replace(/\r?\n/g, '<br>') : `<span class="weekly-empty">${empty}</span>`;
}

function weeklyHtmlLines(value, empty = '待补充') {
  const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return lines.length
    ? `<ul>${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>`
    : `<p class="weekly-empty">${empty}</p>`;
}

function weeklyReportBody(report) {
  const entries = report.entries.filter(entry => entry.title.trim());
  const done = entries.filter(entry => entry.status === 'done').length;
  const doing = entries.filter(entry => entry.status === 'doing').length;
  const blocked = entries.filter(entry => entry.status === 'blocked').length;
  const statusText = { done: '已完成', doing: '进行中', blocked: '受阻' };
  const dateRange = report.weekStart && report.weekEnd
    ? `${esc(report.weekStart)} 至 ${esc(report.weekEnd)}`
    : esc(report.weekStart || report.weekEnd || '未设置周期');
  const itemTable = entries.length
    ? `<div class="weekly-table-wrap"><table><thead><tr><th>日期</th><th>类型</th><th>工作内容与记录</th><th>状态</th></tr></thead><tbody>${entries.map(entry =>
      `<tr><td>${esc(entry.date || '—')}</td><td>${esc(entry.category)}</td><td><strong>${esc(entry.title)}</strong>${entry.detail ? `<div>${weeklyHtmlText(entry.detail)}</div>` : ''}</td><td><span class="weekly-status weekly-${entry.status}">${statusText[entry.status]}</span></td></tr>`
    ).join('')}</tbody></table></div>`
    : '<p class="weekly-empty">本周暂无工作条目</p>';
  const figure = report.figureSvg
    ? `<figure class="weekly-figure">${report.figureCaption ? `<figcaption>${esc(report.figureCaption)}</figcaption>` : ''}${report.figureSvg}</figure>`
    : '';
  return `<article class="weekly-document">
    <header class="weekly-document-head">
      <p class="weekly-eyebrow">PLASMID STUDIO · WEEKLY UPDATE</p>
      <h1>${esc(report.title || '实验周报')}</h1>
      <p class="weekly-period">${dateRange}</p>
      <div class="weekly-meta"><span>${esc(report.lab || '课题组未填写')}</span><span>${esc(report.project || '项目未填写')}</span></div>
    </header>
    <div class="weekly-metrics"><span><strong>${entries.length}</strong> 条工作记录</span><span><strong>${done}</strong> 已完成</span><span><strong>${doing}</strong> 进行中</span><span><strong>${blocked}</strong> 受阻</span></div>
    <section><h2>本周目标</h2><p>${weeklyHtmlText(report.objective)}</p></section>
    ${report.summary.trim() ? `<section><h2>本周进展摘要</h2><p>${weeklyHtmlText(report.summary)}</p></section>` : ''}
    <section><h2>工作进展</h2>${itemTable}</section>
    <section><h2>阶段结果与数据</h2><p>${weeklyHtmlText(report.results)}</p></section>
    <section><h2>问题、风险与需支持</h2><p>${weeklyHtmlText(report.blockers, '无')}</p></section>
    <section><h2>下周计划</h2>${weeklyHtmlLines(report.nextWeek)}</section>
    <section><h2>阶段节点</h2><p>${weeklyHtmlText(report.milestones, '未设置')}</p></section>
    ${figure ? `<section><h2>构建图谱</h2>${figure}</section>` : ''}
    <footer>本报告由 Plasmid Studio 本地生成 · ${esc(new Date().toLocaleDateString())}</footer>
  </article>`;
}

const WEEKLY_EXPORT_CSS = `
*{box-sizing:border-box}body{margin:0;padding:32px;background:#f2f5f9;color:#203047;font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.weekly-document{max-width:920px;margin:0 auto;background:#fff;padding:56px 64px;border:1px solid #e1e7ef;border-radius:12px;box-shadow:0 12px 40px #1c34501a}
.weekly-document-head{border-bottom:2px solid #e8eef5;padding-bottom:24px}.weekly-eyebrow{font-size:11px;letter-spacing:2px;color:#3672bd;font-weight:700}
.weekly-document h1{font-size:30px;line-height:1.25;margin:8px 0}.weekly-period{color:#586c84;margin:0}.weekly-meta{display:flex;gap:12px;flex-wrap:wrap;margin-top:16px}
.weekly-meta span{background:#f1f5fa;padding:5px 10px;border-radius:5px;font-size:13px}.weekly-metrics{display:flex;gap:12px;flex-wrap:wrap;padding:16px 0;border-bottom:1px solid #e8eef5}
.weekly-metrics span{padding:7px 12px;background:#f5f8fc;border-radius:6px;color:#63768d;font-size:13px}.weekly-metrics strong{color:#244d80}
.weekly-document section{margin:25px 0}.weekly-document h2{font-size:17px;margin:0 0 10px;color:#294767}.weekly-document p{margin:0;white-space:normal}
.weekly-table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;vertical-align:top;padding:10px;border-bottom:1px solid #e8edf3}th{background:#f6f8fb;color:#50657d;font-weight:600}
.weekly-status{display:inline-block;padding:2px 8px;border-radius:20px;white-space:nowrap;font-size:11px}.weekly-done{background:#e5f5ec;color:#247348}.weekly-doing{background:#e9f1ff;color:#3269b4}.weekly-blocked{background:#fff0e8;color:#ad542c}
.weekly-empty{color:#9aa7b6}.weekly-document ul{padding-left:22px;margin:0}.weekly-document li{margin:6px 0}.weekly-figure{margin:0}.weekly-figure figcaption{font-size:12px;color:#718197;margin-bottom:8px}.weekly-figure svg{display:block;width:100%;height:auto;max-height:900px}
.weekly-document footer{margin-top:32px;padding-top:12px;border-top:1px solid #e8eef5;color:#8b98a9;font-size:11px}
@media(max-width:680px){body{padding:10px}.weekly-document{padding:26px 20px}.weekly-document h1{font-size:24px}.weekly-table-wrap{margin:0 -8px}th,td{padding:8px 6px;font-size:12px}}
@media print{body{padding:0;background:#fff}.weekly-document{max-width:none;padding:0;border:0;border-radius:0;box-shadow:none}@page{margin:15mm}}
`;

function weeklyExportHtml(report) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(report.title || '实验周报')}</title><style>${WEEKLY_EXPORT_CSS}</style></head><body>${weeklyReportBody(report)}</body></html>`;
}

function weeklyMarkdown(report) {
  const markdownText = value => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = [
    `# ${markdownText(report.title || '实验周报')}`,
    '',
    `**周期：** ${markdownText(report.weekStart || '未设置')} 至 ${markdownText(report.weekEnd || '未设置')}  `,
    `**课题组：** ${markdownText(report.lab || '未填写')}  `,
    `**项目：** ${markdownText(report.project || '未填写')}`,
    '',
    '## 本周目标',
    markdownText(report.objective || '待补充'),
    ''
  ];
  if (report.summary.trim()) lines.push('## 本周进展摘要', markdownText(report.summary), '');
  lines.push('## 工作进展');
  const entries = report.entries.filter(entry => entry.title.trim());
  if (!entries.length) lines.push('本周暂无工作条目');
  for (const entry of entries) {
    const status = { done: '已完成', doing: '进行中', blocked: '受阻' }[entry.status];
    lines.push(`- **${markdownText(entry.date || '未填日期')} · ${markdownText(entry.category)} · ${markdownText(entry.title)}**（${status}）`);
    if (entry.detail) lines.push(`  ${markdownText(entry.detail).replace(/\r?\n/g, '\n  ')}`);
  }
  lines.push('', '## 阶段结果与数据', markdownText(report.results || '待补充'),
    '', '## 问题、风险与需支持', markdownText(report.blockers || '无'),
    '', '## 下周计划', markdownText(report.nextWeek || '待补充'),
    '', '## 阶段节点', markdownText(report.milestones || '未设置'));
  if (report.figureSvg) lines.push('', '## 构建图谱', markdownText(report.figureCaption || '图谱已包含在 HTML 周报中；Markdown 不嵌入 SVG。'));
  return lines.join('\n');
}

function weeklyEntriesCSV(report) {
  const rows = [
    ['日期', '类型', '状态', '工作内容', '记录与数据'],
    ...report.entries.map(entry => [
      entry.date, entry.category,
      { done: '已完成', doing: '进行中', blocked: '受阻' }[entry.status],
      entry.title, entry.detail
    ])
  ];
  const cell = value => {
    let text = String(value ?? '');
    if (/^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function weeklySafeFilename(value) {
  return String(value || '实验周报').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 100) || '实验周报';
}

function weeklyRenderArchive() {
  const select = document.getElementById('weekly-report-select');
  select.innerHTML = weeklyArchive.reports.map(report =>
    `<option value="${esc(report.id)}">${esc(report.weekStart || '未设日期')} · ${esc(report.title || '未命名周报')}</option>`
  ).join('');
  select.value = weeklyArchive.activeId;
}

function weeklyEntryGuidance(category) {
  const guidance = {
    '实验': ['如：完成菌落 PCR 验证', '目的、样本编号、关键条件、观察结果与重复数'],
    '数据分析': ['如：完成测序峰图分析', '数据来源、分析方法、关键指标与结论'],
    '构建': ['如：完成载体拼接与转化', '载体/片段名称、策略、关键条件与验证结果'],
    '设计': ['如：完成引物或实验方案设计', '设计依据、参数、候选方案与待确认项'],
    '讨论': ['如：讨论并确定验证方案', '讨论结论、待确认事项、负责人和时间点'],
    '写作': ['如：完成方法部分初稿', '文稿章节、修改内容、证据来源与待补充项'],
    '其他': ['简要描述本次工作', '补充必要的背景、数据、结论或文件编号']
  };
  return guidance[category] || guidance['其他'];
}

function weeklyRenderEntries(report) {
  const list = document.getElementById('weekly-report-items');
  const entries = report.entries.length ? report.entries : [];
  list.innerHTML = entries.map((entry, index) => `
    <fieldset class="weekly-item" data-weekly-item="${index}">
      <div class="weekly-item-head"><strong>工作记录 ${index + 1}</strong><button type="button" class="quiet small" data-weekly-remove="${index}" aria-label="删除工作记录 ${index + 1}">删除</button></div>
      <div class="weekly-item-grid">
        <label>日期<input type="date" data-weekly-item-field="date" value="${esc(entry.date)}"></label>
        <label>类型<select data-weekly-item-field="category">${['实验','数据分析','构建','设计','讨论','写作','其他'].map(value => `<option ${entry.category === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
        <label>状态<select data-weekly-item-field="status"><option value="done" ${entry.status === 'done' ? 'selected' : ''}>已完成</option><option value="doing" ${entry.status === 'doing' ? 'selected' : ''}>进行中</option><option value="blocked" ${entry.status === 'blocked' ? 'selected' : ''}>受阻</option></select></label>
        <label class="weekly-item-title">工作内容<input type="text" data-weekly-item-field="title" maxlength="200" value="${esc(entry.title)}" placeholder="${esc(weeklyEntryGuidance(entry.category)[0])}"></label>
        <label class="weekly-item-detail">记录与数据<textarea data-weekly-item-field="detail" maxlength="2000" rows="2" placeholder="${esc(weeklyEntryGuidance(entry.category)[1])}">${esc(entry.detail)}</textarea></label>
      </div>
    </fieldset>`).join('') || '<p class="weekly-form-hint">添加工作记录，周报会自动汇总完成、进行中和受阻数量。</p>';
}

function weeklyRenderEditor() {
  const report = weeklyCurrent();
  if (!report) return;
  for (const field of ['title','lab','project','weekStart','weekEnd','objective','summary','results','blockers','nextWeek','milestones','figureCaption']) {
    const control = document.querySelector(`[data-weekly-field="${field}"]`);
    control.value = report[field] || '';
  }
  document.getElementById('weekly-figure-status').textContent = report.figureSvg
    ? '已附加当前图谱；项目替换后请重新获取以更新。'
    : '尚未附加图谱。';
  weeklyRenderEntries(report);
  weeklyRenderArchive();
  weeklyRenderPreview();
  weeklyRenderCompleteness(report);
  weeklyStatus(weeklyLoadWarning || '自动保存到此浏览器；导出 JSON 可转移到其他电脑。', !!weeklyLoadWarning);
}

function weeklyRenderPreview() {
  const report = weeklyCurrent();
  if (!report) return;
  const body = weeklyReportBody(report);
  document.getElementById('weekly-report-preview').innerHTML = body;
  document.getElementById('weekly-report-print').innerHTML = body;
}

function weeklyCollectForm() {
  const report = weeklyCurrent();
  if (!report) return;
  for (const field of ['title','lab','project','weekStart','weekEnd','objective','summary','results','blockers','nextWeek','milestones','figureCaption']) {
    report[field] = document.querySelector(`[data-weekly-field="${field}"]`).value;
  }
  report.entries = [...document.querySelectorAll('.weekly-item')].map(item => {
    const value = field => item.querySelector(`[data-weekly-item-field="${field}"]`).value;
    return { date: value('date'), category: value('category'), status: value('status'), title: value('title'), detail: value('detail') };
  });
  report.updatedAt = new Date().toISOString();
  const selected = document.querySelector('#weekly-report-select option:checked');
  if (selected) selected.textContent = `${report.weekStart || '未设日期'} · ${report.title || '未命名周报'}`;
  weeklyRenderPreview();
  weeklyRenderCompleteness(report);
  queueWeeklySave();
}

function weeklyBuildSummary(report) {
  const groups = [
    ['已完成', 'done'],
    ['进行中', 'doing'],
    ['受阻', 'blocked']
  ].map(([label, status]) => [label, report.entries.filter(entry => entry.status === status && entry.title.trim())])
    .filter(([, entries]) => entries.length);
  if (!groups.length) return '';
  return groups.map(([label, entries]) => {
    const listed = entries.slice(0, 5).map(entry => {
      const detail = entry.detail.trim().replace(/\s+/g, ' ');
      const detailChars = Array.from(detail);
      const excerpt = detailChars.length > 120 ? `${detailChars.slice(0, 119).join('').trimEnd()}…` : detail;
      return `[${entry.category}] ${entry.title.trim()}${excerpt ? `（${excerpt}）` : ''}`;
    });
    const remaining = entries.length - listed.length;
    if (remaining) listed.push(`另有 ${remaining} 项，详见下方工作记录`);
    return `${label} ${entries.length} 项工作，主要包括：${listed.join('；')}。`;
  }).join('\n\n');
}

function weeklyGenerateSummary() {
  weeklyCollectForm();
  const report = weeklyCurrent();
  const draft = weeklyBuildSummary(report);
  if (!draft) {
    weeklyStatus('先添加至少一条有工作内容的记录，再生成摘要。', true);
    return;
  }
  if (report.summary.trim() && !window.confirm('用当前工作记录重新生成摘要草稿？现有摘要文字将被替换。')) return;
  report.summary = draft;
  document.querySelector('[data-weekly-field="summary"]').value = draft;
  weeklyCollectForm();
  weeklyStatus('摘要草稿已生成；请核对事实后再导出。');
}

function weeklyRenderCompleteness(report) {
  const missing = [];
  if (!report.objective.trim()) missing.push('本周目标');
  if (!report.entries.some(entry => entry.title.trim())) missing.push('工作记录');
  if (!report.results.trim()) missing.push('阶段结果与数据');
  if (!report.nextWeek.trim()) missing.push('下周计划');
  const status = document.getElementById('weekly-completeness');
  if (!status) return;
  status.textContent = missing.length ? `建议补充：${missing.join('、')}` : '核心周报内容已填写';
  status.classList.toggle('is-complete', !missing.length);
}

function weeklyNewReport() {
  if (weeklyArchive.reports.length >= WEEKLY_REPORT_LIMIT) {
    persistWeeklyArchive();
    weeklyStatus(`周报档案最多保留 ${WEEKLY_REPORT_LIMIT} 份；请先导出并删除旧档案。`, true);
    return;
  }
  weeklyStorageLocked = false;
  weeklyLoadWarning = '';
  const report = weeklyDefaultReport();
  weeklyArchive.reports.unshift(report);
  weeklyArchive.reports = weeklyArchive.reports.slice(0, WEEKLY_REPORT_LIMIT);
  weeklyArchive.activeId = report.id;
  weeklyStorageLocked = false;
  weeklyLoadWarning = '';
  weeklyRenderEditor();
  persistWeeklyArchive();
}

function weeklyCloneForNextWeek() {
  weeklyCollectForm();
  if (weeklyArchive.reports.length >= WEEKLY_REPORT_LIMIT) {
    persistWeeklyArchive();
    weeklyStatus(`周报档案最多保留 ${WEEKLY_REPORT_LIMIT} 份；请先导出并删除旧档案。`, true);
    return;
  }
  const current = weeklyCurrent();
  const start = new Date(`${current.weekStart || weeklyWeekRange().start}T12:00:00`);
  const end = new Date(`${current.weekEnd || current.weekStart || weeklyWeekRange().end}T12:00:00`);
  start.setDate(start.getDate() + 7);
  end.setDate(end.getDate() + 7);
  const next = weeklyDefaultReport({ start: weeklyDateValue(start), end: weeklyDateValue(end) });
  next.title = current.title ? `${current.title} · 下周` : `实验周报 ${next.weekStart}`;
  next.lab = current.lab;
  next.project = current.project;
  next.objective = current.nextWeek;
  next.milestones = current.milestones;
  weeklyArchive.reports.unshift(next);
  weeklyArchive.reports = weeklyArchive.reports.slice(0, WEEKLY_REPORT_LIMIT);
  weeklyArchive.activeId = next.id;
  weeklyRenderEditor();
  persistWeeklyArchive();
}

function weeklyMakeArchive() {
  const report = weeklyCurrent();
  if (!report) return;
  report.updatedAt = new Date().toISOString();
  queueWeeklySave();
}

function weeklyExport(extension) {
  weeklyCollectForm();
  const report = normalizeWeeklyReport(weeklyCurrent());
  const name = `${weeklySafeFilename(report.title)}-${report.weekStart || '周报'}`;
  if (extension === 'html') {
    download(new Blob([weeklyExportHtml(report)], { type: 'text/html;charset=utf-8' }), `${name}.html`);
  } else if (extension === 'md') {
    download(new Blob([weeklyMarkdown(report)], { type: 'text/markdown;charset=utf-8' }), `${name}.md`);
  } else if (extension === 'csv') {
    download(new Blob([weeklyEntriesCSV(report)], { type: 'text/csv;charset=utf-8' }), `${name}-工作记录.csv`);
  } else {
    download(new Blob([JSON.stringify({ format: 'plasmid-studio-weekly-report', version: 1, report }, null, 2)], { type: 'application/json;charset=utf-8' }), `${name}.weekly.json`);
  }
  persistWeeklyArchive();
}

function weeklyPrint() {
  weeklyCollectForm();
  document.body.classList.add('print-weekly-report');
  const cleanup = () => document.body.classList.remove('print-weekly-report');
  window.addEventListener('afterprint', cleanup, { once: true });
  try {
    window.print();
  } catch (error) {
    window.removeEventListener('afterprint', cleanup);
    cleanup();
    weeklyStatus(`打印窗口未能打开：${error.message}`, true);
  }
}

function weeklyCaptureFigure() {
  weeklyCollectForm();
  try {
    const report = weeklyCurrent();
    report.figureSvg = sanitizeWeeklySvg(MapStudio.getSVG());
    report.figureCaption = report.figureCaption || `${weeklyProjectName()} · ${new Date().toLocaleDateString()}`;
    document.querySelector('[data-weekly-field="figureCaption"]').value = report.figureCaption;
    document.getElementById('weekly-figure-status').textContent = '已附加当前图谱；项目替换后请重新获取以更新。';
    weeklyRenderPreview();
    const saved = persistWeeklyArchive();
    toast(saved ? '当前图谱已附加并保存到周报' : '当前图谱已附加，但周报本地保存失败。');
  } catch (error) {
    document.getElementById('weekly-figure-status').textContent = `图谱未能附加：${error.message}`;
    weeklyStatus(`图谱未能附加：${error.message}`, true);
  }
}

function weeklyImportFile(file) {
  if (!file) return Promise.resolve();
  return file.text().then(text => {
    if (text.length > WEEKLY_REPORT_STORAGE_LIMIT) throw Error('周报 JSON 超过 1.8 MB。');
    const input = JSON.parse(text);
    if (input?.format !== 'plasmid-studio-weekly-report' || input.version !== 1) {
      throw Error('请选择 Plasmid Studio 导出的 .weekly.json 周报。');
    }
    if (weeklyArchive.reports.length >= WEEKLY_REPORT_LIMIT) {
      throw Error(`周报档案最多保留 ${WEEKLY_REPORT_LIMIT} 份；请先导出并删除旧档案。`);
    }
    const report = normalizeWeeklyReport(input.report);
    report.id = weeklyId();
    report.title = `${report.title || '实验周报'}（导入）`;
    report.updatedAt = new Date().toISOString();
    weeklyArchive.reports.unshift(report);
    weeklyArchive.activeId = report.id;
    weeklyRenderEditor();
    const saved = persistWeeklyArchive();
    toast(saved ? '周报已导入并保存到此浏览器' : '周报已导入当前会话，但本地保存失败。');
  }).catch(error => {
    weeklyStatus(`导入失败：${error.message}`, true);
  });
}

function weeklyDialogMarkup() {
  return `<dialog id="weekly-report-dialog" class="weekly-dialog" aria-labelledby="weekly-title">
    <div class="weekly-dialog-head">
      <div><p class="weekly-dialog-kicker">LOCAL REPORT WORKSPACE</p><h2 id="weekly-title">实验周报工作台</h2></div>
      <button type="button" id="weekly-close">关闭</button>
    </div>
    <div class="weekly-archive-bar">
      <label>周报档案<select id="weekly-report-select" aria-label="选择已保存周报"></select></label>
      <button type="button" id="weekly-new">新建周报</button>
      <button type="button" id="weekly-next">复制为下周</button>
      <button type="button" id="weekly-delete" class="quiet">删除</button>
      <span id="weekly-save-status" role="status" aria-live="polite"></span>
    </div>
    <div class="weekly-workspace">
      <div class="weekly-editor">
        <div class="weekly-field-grid">
          <label>周报标题<input data-weekly-field="title" maxlength="200"></label>
          <label>课题组 / 实验室<input data-weekly-field="lab" maxlength="200" placeholder="填写组名或汇报人"></label>
          <label>项目 / 课题<input data-weekly-field="project" maxlength="300"></label>
          <label>起始日期<input type="date" data-weekly-field="weekStart"></label>
          <label>结束日期<input type="date" data-weekly-field="weekEnd"></label>
        </div>
        <label class="weekly-long-field">本周目标<textarea data-weekly-field="objective" maxlength="4000" rows="3" placeholder="本周拟解决的问题、实验目标或分析任务"></textarea></label>
        <div class="weekly-section-head"><div><h3>工作记录</h3><p>逐条记录事实、状态和数据；下方摘要只依据这些记录生成，不补写未提供的信息。</p></div><div class="weekly-entry-tools"><label>记录模板<select id="weekly-entry-template"><option>实验</option><option>构建</option><option>数据分析</option><option>设计</option><option>讨论</option><option>写作</option><option>其他</option></select></label><button type="button" id="weekly-add-item" class="primary">添加记录</button></div></div>
        <div id="weekly-report-items"></div>
        <div class="weekly-summary-tools"><label class="weekly-long-field">本周进展摘要<textarea data-weekly-field="summary" maxlength="6000" rows="4" placeholder="可从工作记录整理为周报表达，再根据实际结果编辑"></textarea></label><button type="button" id="weekly-generate-summary">生成 / 更新摘要</button><span>本地整理，不调用外部 AI；生成后请核对事实与数据。</span></div>
        <label class="weekly-long-field">阶段结果与数据<textarea data-weekly-field="results" maxlength="6000" rows="4" placeholder="记录观察到的结果、关键数值及其解释；没有的数据不要补写"></textarea></label>
        <label class="weekly-long-field">问题、风险与需支持<textarea data-weekly-field="blockers" maxlength="4000" rows="3" placeholder="尚未解决的问题、风险或需要的协助；没有则留空"></textarea></label>
        <label class="weekly-long-field">下周计划<textarea data-weekly-field="nextWeek" maxlength="4000" rows="3" placeholder="每行一项，便于周报中分条展示"></textarea></label>
        <label class="weekly-long-field">阶段节点<textarea data-weekly-field="milestones" maxlength="3000" rows="2" placeholder="里程碑、阶段判断或待确认事项"></textarea></label>
        <div class="weekly-figure-tools">
          <div><strong>图谱附图</strong><span id="weekly-figure-status"></span></div>
          <button type="button" id="weekly-capture-figure">附加当前图谱</button>
          <label>图注<input data-weekly-field="figureCaption" maxlength="500" placeholder="图注（可选）"></label>
        </div>
      </div>
      <aside class="weekly-preview-panel"><div class="weekly-preview-title"><strong>实时预览</strong><span id="weekly-completeness" aria-live="polite"></span></div><div id="weekly-report-preview"></div></aside>
    </div>
    <div class="weekly-dialog-foot">
      <span>周报和草稿保存在此浏览器；用 JSON 档案在其他电脑继续编辑。</span>
      <div><button type="button" id="weekly-export-json">导出 JSON</button><button type="button" id="weekly-import">导入 JSON</button><button type="button" id="weekly-export-csv">工作记录 CSV</button><button type="button" id="weekly-export-md">Markdown</button><button type="button" id="weekly-export-html" class="primary">导出 HTML</button><button type="button" id="weekly-print">打印 / PDF</button></div>
    </div>
  </dialog>
  <input hidden id="weekly-import-input" type="file" accept=".weekly.json,.json">
  <article id="weekly-report-print" class="weekly-print-root"></article>`;
}

function initWeeklyReport() {
  const action = document.createElement('button');
  action.type = 'button';
  action.id = 'weekly-report-btn';
  action.textContent = '周报工作台';
  action.title = '记录本周进展并生成可移植周报';
  document.querySelector('.top-actions').insertBefore(action, document.getElementById('history-btn'));
  document.body.insertAdjacentHTML('beforeend', weeklyDialogMarkup());
  loadWeeklyArchive();

  const dialog = document.getElementById('weekly-report-dialog');
  document.getElementById('weekly-report-btn').onclick = () => {
    weeklyRenderEditor();
    dialog.showModal();
  };
  document.getElementById('weekly-close').onclick = () => {
    weeklyCollectForm();
    const saved = persistWeeklyArchive();
    dialog.close();
    if (!saved) toast('周报未能自动保存；请导出 JSON 保留当前内容。');
  };
  dialog.addEventListener('input', event => {
    if (event.target.matches('[data-weekly-field], [data-weekly-item-field]')) weeklyCollectForm();
  });
  dialog.addEventListener('change', event => {
    if (event.target.matches('[data-weekly-field], [data-weekly-item-field]')) weeklyCollectForm();
  });
  document.getElementById('weekly-report-select').onchange = event => {
    weeklyCollectForm();
    weeklyArchive.activeId = event.target.value;
    weeklyRenderEditor();
  };
  document.getElementById('weekly-new').onclick = () => {
    weeklyCollectForm();
    weeklyNewReport();
  };
  document.getElementById('weekly-next').onclick = weeklyCloneForNextWeek;
  document.getElementById('weekly-delete').onclick = () => {
    const report = weeklyCurrent();
    if (!report || !window.confirm(`删除“${report.title || '未命名周报'}”？此操作无法撤销。`)) return;
    weeklyArchive.reports = weeklyArchive.reports.filter(entry => entry.id !== report.id);
    if (!weeklyArchive.reports.length) weeklyArchive.reports.push(weeklyDefaultReport());
    weeklyArchive.activeId = weeklyArchive.reports[0].id;
    weeklyRenderEditor();
    persistWeeklyArchive();
  };
  document.getElementById('weekly-add-item').onclick = () => {
    weeklyCollectForm();
    const report = weeklyCurrent();
    report.entries.push({ date: report.weekStart, category: document.getElementById('weekly-entry-template').value || '实验', status: 'doing', title: '', detail: '' });
    weeklyRenderEditor();
    document.querySelector('.weekly-item:last-child [data-weekly-item-field="title"]')?.focus();
    persistWeeklyArchive();
  };
  document.getElementById('weekly-generate-summary').onclick = weeklyGenerateSummary;
  document.getElementById('weekly-report-items').addEventListener('click', event => {
    const button = event.target.closest('[data-weekly-remove]');
    if (!button) return;
    weeklyCollectForm();
    const report = weeklyCurrent();
    report.entries.splice(Number(button.dataset.weeklyRemove), 1);
    weeklyRenderEditor();
    persistWeeklyArchive();
  });
  document.getElementById('weekly-report-items').addEventListener('change', event => {
    if (!event.target.matches('[data-weekly-item-field="category"]')) return;
    const [title, detail] = weeklyEntryGuidance(event.target.value);
    const item = event.target.closest('.weekly-item');
    item.querySelector('[data-weekly-item-field="title"]').placeholder = title;
    item.querySelector('[data-weekly-item-field="detail"]').placeholder = detail;
  });
  document.getElementById('weekly-capture-figure').onclick = weeklyCaptureFigure;
  document.getElementById('weekly-export-html').onclick = () => weeklyExport('html');
  document.getElementById('weekly-export-md').onclick = () => weeklyExport('md');
  document.getElementById('weekly-export-csv').onclick = () => weeklyExport('csv');
  document.getElementById('weekly-export-json').onclick = () => weeklyExport('json');
  document.getElementById('weekly-print').onclick = weeklyPrint;
  document.getElementById('weekly-import').onclick = () => document.getElementById('weekly-import-input').click();
  document.getElementById('weekly-import-input').onchange = async event => {
    try { await weeklyImportFile(event.target.files[0]); }
    finally { event.target.value = ''; }
  };
  window.addEventListener('beforeunload', () => {
    if (dialog.open) {
      weeklyCollectForm();
      persistWeeklyArchive();
    }
  });
  if (weeklyLoadWarning) weeklyStatus(weeklyLoadWarning, true);
}

initWeeklyReport();
