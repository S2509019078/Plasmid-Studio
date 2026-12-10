from pathlib import Path
import json
root=Path(__file__).resolve().parent
html=(root/'shell.html').read_text()
for name,file in [('STYLE','style.css'),('PARSERS','parsers.js'),('PPTX_VENDOR','vendor/pptxgenjs-4.0.1.bundle.js'),('ZIP_VENDOR','vendor/jszip.min.js'),('APP','app.js')]:
    content=(root/file).read_text()
    if name=='APP':
        content=(root/'comparison.js').read_text()+'\n'+(root/'publication.js').read_text()+'\n'+(root/'workflow.js').read_text()+'\n'+(root/'lab-style.js').read_text()+'\n'+(root/'donor.js').read_text()+'\n'+(root/'paper-output.js').read_text()+'\n'+(root/'rich-labels.js').read_text()+'\n'+(root/'primer-analysis.js').read_text()+'\n'+(root/'pptx-export.js').read_text()+'\n'+content+'\n'+(root/'sequence-analysis.js').read_text()
    html=html.replace('/*'+name+'*/',content.replace('</script','<\\/script') if name.endswith('VENDOR') else content)
html=html.replace('/*DEMO*/',json.dumps(json.loads((root/'demo.json').read_text()),ensure_ascii=False).replace('</','<\\/'))
if (root/'notices.txt').exists():
    html+=(root/'notices.txt').read_text()
weekly=(root/'weekly-report.js').read_text()
weekly=weekly.replace('</script','<\\/script')
html=html.replace('</body>','<script>'+weekly+'</script></body>')
html=html.replace('<title>Plasmid Studio 2.4.7 ·','<title>Plasmid Studio 2.6.1 ·')
html=html.replace('<span class="version-tag">2.4.7</span>','<span class="version-tag">2.6.1</span>')
(root.parent/'index.html').write_text(html)
print('Built index.html')

