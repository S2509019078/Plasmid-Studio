/* Local-only map-data parsers. SnapGene packet and coordinate conventions
 * are documented by Bio.SeqIO.SnapGeneIO (Biopython). This reader extracts
 * annotations for drawing and DNA for local PCR length analysis; it does not
 * modify or export sequence files. */
const MapIO = (() => {
  const plain = s => String(s || '').replace(/<[^>]*>/g, '').trim();
  const color = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#4380cf';
  function range(a, b, length) {
    if (![a,b].every(Number.isInteger) || a < 0 || a >= length || b < 0 || b > length) throw Error('注释坐标超出序列范围。');
    return a < b ? [[a,b]] : [[a,length], [0,b]].filter(s => s[1] > s[0]);
  }
  function xml(s) {
    const doc = new DOMParser().parseFromString(s, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('文件中的 XML 注释无法解析。');
    return doc;
  }
  function snapgene(buffer, filename) {
    const bytes = new Uint8Array(buffer), view = new DataView(buffer), decode = new TextDecoder();
    let offset = 0, length = 0, topology = 'linear', packets = [], sequence;
    while (offset < bytes.length) {
      if (offset + 5 > bytes.length) throw Error('SnapGene 文件不完整。');
      const type = bytes[offset], size = view.getUint32(offset + 1);
      if (offset + 5 + size > bytes.length) throw Error('SnapGene 数据块不完整。');
      const data = bytes.subarray(offset + 5, offset + 5 + size);
      if (!offset && (type !== 9 || size !== 14 || decode.decode(data.subarray(0,8)) !== 'SnapGene')) throw Error('这不是有效的 SnapGene .dna 文件。');
      if (type === 0) {
        if (length) throw Error('暂不支持包含多条序列的 SnapGene 文件。');
        length = size - 1; topology = (data[0] & 1) ? 'circular' : 'linear';
        if(length<=1000000)sequence=decode.decode(data.subarray(1)).toUpperCase();
      }
      if (type === 10 || type === 5) packets.push([type, decode.decode(data)]);
      offset += size + 5;
    }
    if (!length) throw Error('没有找到 DNA 序列。');
    const features = [];
    for (const [type, data] of packets) {
      if (type !== 10) continue;
      for (const el of xml(data).querySelectorAll('Feature')) {
        let segments = [], firstColor;
        for (const seg of el.querySelectorAll('Segment')) {
          if (seg.getAttribute('type') === 'gap') continue;
          const match = /^(\d+)-(\d+)$/.exec(seg.getAttribute('range'));
          if (!match) throw Error('遇到无法识别的 SnapGene 注释区间。');
          segments.push(...range(Number(match[1])-1, Number(match[2]), length));
          firstColor ||= seg.getAttribute('color');
        }
        if (!segments.length) continue;
        features.push({id:`f${features.length}`, name:plain(el.getAttribute('name')) || '未命名', type:el.getAttribute('type') || 'misc_feature',
          direction:el.getAttribute('directionality') === '2' ? -1 : (el.getAttribute('directionality') === '1' ? 1 : 0),
          segments, sourceColor:color(firstColor), sourceVisible:el.getAttribute('visible') !== '0'});
      }
    }
    for (const [type, data] of packets) {
      if (type !== 5) continue;
      const doc = xml(data), params = doc.querySelector('HybridizationParams');
      const minLength = Number(params?.getAttribute('minContinuousMatchLen') || 0), minTm = Number(params?.getAttribute('minMeltingTemperature') || 0);
      for (const primer of doc.querySelectorAll('Primer')) {
        const seen = new Set();
        for (const site of primer.querySelectorAll('BindingSite')) {
          const loc = site.getAttribute('location'), direction = site.getAttribute('boundStrand') === '1' ? -1 : 1;
          const key = `${loc}:${direction}`;
          if (seen.has(key)) continue;
          if (site.hasAttribute('annealedBases') && site.getAttribute('annealedBases').length < minLength) continue;
          if (site.hasAttribute('meltingTemperature') && Number(site.getAttribute('meltingTemperature')) < minTm) continue;
          const match = /^(\d+)-(\d+)$/.exec(loc);
          if (!match) throw Error('引物结合位置无法识别。');
          const segments = range(Number(match[1]), Number(match[2])+1, length);
          seen.add(key);
          features.push({id:`f${features.length}`,name:plain(primer.getAttribute('name')) || '引物',type:'primer_bind',direction,segments,...retainedPrimerSequence(primer.getAttribute('sequence')),sourceColor:'#d54c54',sourceVisible:false});
        }
      }
    }
    return {name:filename.replace(/\.dna$/i,''), sourceFile:filename, length, topology, features, warnings:length>1000000?['序列超过 1 Mb：仅保留注释坐标，不支持按引物序列查找。']:[],...retainedSequence(sequence,length)};
  }
  function parseLocation(raw, length) {
    const loc = raw.replace(/\s/g,'');
    function read(expr, reverse = false) {
      if (expr.startsWith('complement(') && expr.endsWith(')')) return read(expr.slice(11,-1), !reverse);
      const compound = /^(join|order)\((.*)\)$/.exec(expr);
      if (compound) {
        let depth=0, start=0, parts=[];
        for(let i=0;i<=compound[2].length;i++) {
          const ch=compound[2][i]; if(ch==='(') depth++; if(ch===')') depth--;
          if((ch===',' && depth===0) || i===compound[2].length) {parts.push(compound[2].slice(start,i));start=i+1;}
        }
        const results=parts.map(p=>read(p,reverse));
        const directions=new Set(results.map(r=>r.direction));
        if(directions.size!==1) throw Error('混合方向的复合注释');
        return {segments:results.flatMap(r=>r.segments),direction:results[0].direction};
      }
      const m = /^[<>]?(\d+)(?:\.\.[<>]?(\d+))?$/.exec(expr);
      if(!m) throw Error('不支持的注释坐标 '+expr);
      return {segments:range(Number(m[1])-1,Number(m[2] || m[1]),length),direction:reverse?-1:1};
    }
    return read(loc);
  }
  function genbank(text, filename) {
    const lines=text.replace(/\r/g,'').split('\n'), locus=lines.find(l=>l.startsWith('LOCUS'));
    if(!locus) throw Error('找不到 GenBank LOCUS 行。');
    if(lines.filter(l=>l.startsWith('LOCUS')).length!==1) throw Error('请导入只含一条序列的 GenBank 文件。');
    const match=/^LOCUS\s+(\S+)\s+(\d+)\s+bp\b/i.exec(locus);
    if(!match) throw Error('无法识别 GenBank 序列长度（仅支持 DNA）。');
    const length=Number(match[2]), blocks=[];let current=null, inFeatures=false;
    for(const line of lines) {
      if(line.startsWith('FEATURES')) {inFeatures=true;continue;}
      if(/^(ORIGIN|CONTIG|BASE COUNT|\/\/)/.test(line)) {inFeatures=false;continue;}
      if(!inFeatures) continue;
      const start=/^ {5}(\S+)\s+(.+)$/.exec(line);
      if(start) {current={type:start[1],raw:start[2],quals:[]};blocks.push(current);}
      else if(current && line.startsWith('                     ')) {
        const v=line.slice(21).trim();
        if(v.startsWith('/')) current.quals.push(v);
        else if(current.quals.length) current.quals[current.quals.length-1]+=' '+v;
        else current.raw+=v;
      }
    }
    const features=[], warnings=[];
    for(const b of blocks) {
      if(b.type==='source') continue;
      const quals={};for(const q of b.quals) {const m=/^\/([^=]+)=(.*)$/.exec(q);if(m) quals[m[1]]=m[2].replace(/^"|"$/g,'').replace(/""/g,'"');}
      const name=plain(quals.label || quals.gene || quals.product || quals.note || b.type);
      const primerData=b.type==='primer_bind'?retainedPrimerSequence(quals.sequence ?? /(?:^|;)\s*sequence:\s*([^;]+)/i.exec(quals.note||'')?.[1]):{};
      try {
        const loc=parseLocation(b.raw,length);
        features.push({id:`f${features.length}`,name,type:b.type,...loc,...primerData,sourceColor:color(quals.ApEinfo_fwdcolor || quals.color),sourceVisible:b.type!=='primer_bind',approximate:/[<>]/.test(b.raw)});
      } catch(e) {warnings.push(`${name}：${e.message}，未导入。`);}
    }
    if(!features.length) throw Error('没有可绘制的注释。请从 SnapGene 导出包含注释的 GenBank 文件。');
    const origin=lines.findIndex(l=>/^ORIGIN\b/.test(l));let sequence;
    if(origin>=0&&length<=1000000){const end=lines.findIndex((l,i)=>i>origin&&/^\/\//.test(l));sequence=lines.slice(origin+1,end<0?undefined:end).join('').replace(/[\s\d]/g,'').toUpperCase();if(!sequence)sequence=undefined;}
    if(length>1000000)warnings.push('序列超过 1 Mb：仅保留注释坐标，不支持按引物序列查找。');
    return {name:filename.replace(/\.(gb|gbk|genbank)$/i,''),sourceFile:filename,length,topology:/\bcircular\b/i.test(locus)?'circular':'linear',features,warnings,...retainedSequence(sequence,length)};
  }
  function retainedSequence(sequence,length){
    if(sequence===undefined)return {};
    if(typeof sequence!=='string'||sequence.length!==length||length>1000000||!/^[ACGTRYSWKMBDHVN]+$/.test(sequence))throw Error('DNA 序列字符或长度与声明不一致。');
    return {sequence};
  }
  function retainedPrimerSequence(value){
    if(value===undefined||value===null||value==='')return {};
    if(typeof value!=='string')throw Error('源引物序列必须是文本。');
    const primerSequence=value.replace(/\s/g,'').toUpperCase();
    if(!primerSequence||primerSequence.length>500||!/^[ACGTRYSWKMBDHVN]+$/.test(primerSequence))throw Error('源引物序列字符不正确或超过 500 nt；请核对原文件。');
    return {primerSequence};
  }
  return {snapgene,genbank,parseLocation,retainedSequence,retainedPrimerSequence};
})();
