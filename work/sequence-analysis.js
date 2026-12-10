'use strict';

const DNA_IUPAC = /^[ACGTRYSWKMBDHVN]+$/;
const DNA_CANONICAL = new Set(['A', 'C', 'G', 'T']);

function analyzeDNASequence(sequence, expectedLength) {
  if (typeof sequence !== 'string' || !sequence.length) throw Error('当前文件没有保存完整 DNA 序列。');
  const dna = sequence.toUpperCase();
  if (!DNA_IUPAC.test(dna)) throw Error('序列含不支持的字符，无法分析。');
  if (Number.isInteger(expectedLength) && dna.length !== expectedLength) {
    throw Error(`序列长度与文件声明不一致：实际 ${dna.length} bp，声明 ${expectedLength} bp。`);
  }

  const counts = { A: 0, C: 0, G: 0, T: 0 };
  for (const base of dna) if (DNA_CANONICAL.has(base)) counts[base]++;
  const canonicalCount = counts.A + counts.C + counts.G + counts.T;
  const gcCount = counts.G + counts.C;
  const atCount = counts.A + counts.T;
  const windowCount = Math.min(24, dna.length);
  const windows = Array.from({ length: windowCount }, (_, index) => {
    const start = Math.floor(index * dna.length / windowCount);
    const end = Math.floor((index + 1) * dna.length / windowCount);
    let canonical = 0, gc = 0;
    for (let i = start; i < end; i++) {
      const base = dna[i];
      if (DNA_CANONICAL.has(base)) {
        canonical++;
        if (base === 'G' || base === 'C') gc++;
      }
    }
    return {
      start: start + 1,
      end,
      canonical,
      gc,
      percent: canonical ? gc / canonical * 100 : null
    };
  });
  return {
    length: dna.length,
    counts,
    canonicalCount,
    ambiguousCount: dna.length - canonicalCount,
    gcPercent: canonicalCount ? gcCount / canonicalCount * 100 : null,
    atPercent: canonicalCount ? atCount / canonicalCount * 100 : null,
    gcSkew: gcCount ? (counts.G - counts.C) / gcCount : null,
    atSkew: atCount ? (counts.A - counts.T) / atCount : null,
    windows
  };
}

function sequenceEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function sequencePercent(value) {
  return value === null ? '—' : `${value.toFixed(2)}%`;
}

function sequenceSkew(value) {
  return value === null ? '—' : value.toFixed(3);
}

function sequenceGCChart(windows) {
  const width = 720, height = 250, left = 52, right = 18, top = 18, bottom = 38;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const barWidth = plotWidth / windows.length;
  const grid = [0, 50, 100].map(value => {
    const y = top + plotHeight * (1 - value / 100);
    return `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#e5ebf3"/><text x="${left - 8}" y="${y + 4}" text-anchor="end">${value}%</text>`;
  }).join('');
  const bars = windows.map((window, index) => {
    const x = left + index * barWidth + barWidth * 0.18;
    const w = Math.max(2, barWidth * 0.64);
    const pct = window.percent;
    const h = pct === null ? 3 : plotHeight * pct / 100;
    const y = top + plotHeight - h;
    const label = pct === null ? '无明确碱基' : `${pct.toFixed(2)}%`;
    return `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="${pct === null ? '#cbd5e1' : '#3a7bd5'}"><title>${window.start}–${window.end} bp · GC ${label}</title></rect>`;
  }).join('');
  return `<svg class="sequence-gc-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="DNA 序列 GC 含量分布">${grid}${bars}<text x="${left}" y="${height - 10}">5′ 起始</text><text x="${width - right}" y="${height - 10}" text-anchor="end">3′ 末端</text></svg>`;
}

function sequenceAnalysisDialogMarkup() {
  return `<dialog id="sequence-analysis-dialog" class="sequence-analysis-dialog" aria-labelledby="sequence-analysis-title">
    <div class="dialog-head"><div><h2 id="sequence-analysis-title">DNA 序列分析</h2><p class="form-note">只读分析当前导入序列；不修改原序列，也不上传数据。</p></div><button type="button" id="sequence-analysis-close">关闭</button></div>
    <label class="sequence-source-label">分析序列<select id="sequence-analysis-source"></select></label>
    <p id="sequence-analysis-state" class="sequence-analysis-state" role="status" aria-live="polite"></p>
    <div id="sequence-analysis-results" hidden>
      <div id="sequence-analysis-metrics" class="sequence-analysis-metrics"></div>
      <section class="sequence-analysis-section"><h3>碱基组成</h3><div id="sequence-analysis-composition" class="sequence-base-grid"></div></section>
      <section class="sequence-analysis-section"><h3>GC 含量分布</h3><div id="sequence-analysis-chart"></div><p class="form-note">沿序列等分为最多 24 个区间；GC% 只按明确碱基 G/C 与 A/T 计算，不确定碱基单独计数。</p><details><summary>查看区间数据</summary><div id="sequence-analysis-table" class="sequence-analysis-table"></div></details></section>
      <div class="sequence-analysis-actions"><button type="button" id="sequence-analysis-export" class="primary">导出分析 CSV</button></div>
    </div>
  </dialog>`;
}

function sequenceAnalysisSources(project) {
  const comparison = project.comparison || {};
  const active = project.view?.layout === 'comparison'
    ? comparison[comparison.active]?.record || project.record
    : project.record;
  const sources = [{ value: 'active', label: project.view?.layout === 'comparison' ? '当前编辑序列' : '当前质粒', record: active }];
  for (const key of ['before', 'after']) {
    const record = comparison[key]?.record;
    if (record && record !== active) sources.push({ value: key, label: key === 'before' ? '编辑前' : '编辑后', record });
  }
  return sources;
}

function sequenceAnalysisCSV(source, stats, topology) {
  const cell = value => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const rows = [
    ['来源', source.label],
    ['名称', source.record.name],
    ['拓扑', topology === 'circular' ? '环状' : '线性'],
    ['长度_bp', stats.length],
    ['A_count', stats.counts.A],
    ['C_count', stats.counts.C],
    ['G_count', stats.counts.G],
    ['T_count', stats.counts.T],
    ['不确定碱基_count', stats.ambiguousCount],
    ['GC_percent', stats.gcPercent === null ? '' : stats.gcPercent.toFixed(2)],
    ['AT_percent', stats.atPercent === null ? '' : stats.atPercent.toFixed(2)],
    ['GC_skew', stats.gcSkew === null ? '' : stats.gcSkew.toFixed(3)],
    ['AT_skew', stats.atSkew === null ? '' : stats.atSkew.toFixed(3)],
    [],
    ['区间起点_bp', '区间终点_bp', '明确碱基_count', 'GC_count', 'GC_percent']
  ];
  for (const window of stats.windows) rows.push([
    window.start, window.end, window.canonical, window.gc,
    window.percent === null ? '' : window.percent.toFixed(2)
  ]);
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}

function renderSequenceAnalysis() {
  const project = MapStudio.getProject();
  const sources = sequenceAnalysisSources(project);
  const select = document.getElementById('sequence-analysis-source');
  const previous = select.value;
  select.innerHTML = sources.map(source => `<option value="${source.value}">${sequenceEscape(source.label)} · ${sequenceEscape(source.record?.name || '未命名')}</option>`).join('');
  select.value = sources.some(source => source.value === previous) ? previous : 'active';
  const source = sources.find(item => item.value === select.value) || sources[0];
  const state = document.getElementById('sequence-analysis-state');
  const results = document.getElementById('sequence-analysis-results');
  results.hidden = true;
  try {
    if (!source?.record?.sequence) throw Error('当前记录没有完整 DNA 序列。请重新导入包含序列的 .dna 或 GenBank 文件；仅有注释坐标时无法计算序列统计。');
    const stats = analyzeDNASequence(source.record.sequence, source.record.length);
    document.getElementById('sequence-analysis-metrics').innerHTML = `
      <div><span>序列长度</span><strong>${stats.length.toLocaleString()} bp</strong></div>
      <div><span>GC 含量</span><strong>${sequencePercent(stats.gcPercent)}</strong></div>
      <div><span>明确碱基</span><strong>${stats.canonicalCount.toLocaleString()}</strong></div>
      <div><span>不确定碱基</span><strong>${stats.ambiguousCount.toLocaleString()}</strong></div>
      <div><span>GC skew · (G−C)/(G+C)</span><strong>${sequenceSkew(stats.gcSkew)}</strong></div>
      <div><span>AT skew · (A−T)/(A+T)</span><strong>${sequenceSkew(stats.atSkew)}</strong></div>`;
    document.getElementById('sequence-analysis-composition').innerHTML = ['A','C','G','T'].map(base => `
      <div class="sequence-base-card sequence-base-${base.toLowerCase()}"><strong>${base}</strong><span>${stats.counts[base].toLocaleString()}</span><small>${(stats.counts[base] / stats.length * 100).toFixed(2)}%</small></div>`
    ).join('') + `<div class="sequence-base-card sequence-base-ambiguous"><strong>不确定</strong><span>${stats.ambiguousCount.toLocaleString()}</span><small>${(stats.ambiguousCount / stats.length * 100).toFixed(2)}%</small></div>`;
    document.getElementById('sequence-analysis-chart').innerHTML = sequenceGCChart(stats.windows);
    document.getElementById('sequence-analysis-table').innerHTML = `<div class="sequence-analysis-table-wrap"><table><thead><tr><th>区间</th><th>明确碱基</th><th>GC 数</th><th>GC%</th></tr></thead><tbody>${stats.windows.map(window => `<tr><td>${window.start.toLocaleString()}–${window.end.toLocaleString()}</td><td>${window.canonical.toLocaleString()}</td><td>${window.gc.toLocaleString()}</td><td>${sequencePercent(window.percent)}</td></tr>`).join('')}</tbody></table></div>`;
    const topology = source.record.topology;
    state.classList.remove('is-error');
    state.textContent = `${source.record.name || '未命名序列'} · ${topology === 'circular' ? '环状' : '线性'} · 统计仅基于已导入序列`;
    results.hidden = false;
    document.getElementById('sequence-analysis-export').onclick = () => {
      const filename = String(source.record.name || 'DNA-sequence').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
      download(new Blob([sequenceAnalysisCSV(source, stats, topology)], { type: 'text/csv;charset=utf-8' }), `${filename || 'DNA-sequence'}-sequence-analysis.csv`);
    };
  } catch (error) {
    state.classList.add('is-error');
    state.textContent = error.message;
  }
}

function initSequenceAnalysis() {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'sequence-analysis-btn';
  button.textContent = '序列分析';
  button.title = '查看碱基组成、GC 含量与序列区间分布';
  document.querySelector('.top-actions').insertBefore(button, document.getElementById('primer-btn'));
  document.body.insertAdjacentHTML('beforeend', sequenceAnalysisDialogMarkup());
  const dialog = document.getElementById('sequence-analysis-dialog');
  button.onclick = () => {
    renderSequenceAnalysis();
    dialog.showModal();
  };
  document.getElementById('sequence-analysis-close').onclick = () => dialog.close();
  document.getElementById('sequence-analysis-source').onchange = renderSequenceAnalysis;
}

initSequenceAnalysis();
