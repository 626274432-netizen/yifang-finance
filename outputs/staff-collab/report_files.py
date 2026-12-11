"""Build the published report from its frozen fields and the editable Word template."""
import io
import os
import re
from decimal import Decimal
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile
from xml.dom import minidom

TEMPLATE = Path(__file__).parent / 'templates' / 'monthly-report.docx'
METRICS = {'revenue':'营业收入','cost':'营业成本','expenses':'期间费用','profit':'净利润',
           'tax':'本期申报应纳税额','paid':'已确认缴纳税额'}
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def word(data, internal=False):
    values = {'公司名称':data['company'], '服务月份':data['period'], '版本':('内部工作稿 · ' if internal else '')+'V'+str(data['edition']),
              '申报完成日':(data.get('filed') or '尚待登记')[:10], '完成事项':data['services'], '配合事项':data['followup'] or '本期无需补充资料。'}
    for key, label in METRICS.items():
        raw = data[key]
        values[label] = format(Decimal(raw), ',.2f') if raw else ('缴纳情况待核实' if key=='paid' else '待补')
    sections = {'风险': data.get('publicRisks', []), '建议': data.get('publicAdvice', []),
                '附件': [a['name'] for a in data.get('attachments', [])]}
    out = io.BytesIO()
    with zipfile.ZipFile(TEMPLATE) as src, zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as dst:
        for name in src.namelist():
            raw = src.read(name)
            if name=='word/document.xml':
                # Preserve prefix declarations referenced by Office compatibility attributes.
                xml=minidom.parseString(raw)
                for t in list(xml.getElementsByTagNameNS(W[1:-1], 't')):
                    token=t.firstChild.data if t.firstChild else ''
                    key=token[1:-1]
                    if key in sections:
                        p=t.parentNode.parentNode
                        lines=sections[key]
                        if not lines:
                            prev=p.previousSibling
                            while prev and prev.nodeType!=prev.ELEMENT_NODE:prev=prev.previousSibling
                            if prev:p.parentNode.removeChild(prev)
                        for line in lines:
                            clone=p.cloneNode(True);clone.getElementsByTagNameNS(W[1:-1],'t')[0].firstChild.data=line
                            p.parentNode.insertBefore(clone,p)
                        p.parentNode.removeChild(p)
                    else:
                        translated=re.sub(r'【([^】]+)】',lambda m: values.get(m[1],m[0]),token)
                        if t.firstChild:
                            lines=translated.splitlines() or ['']
                            t.firstChild.data=lines[0]
                            for line in lines[1:]:
                                t.parentNode.appendChild(xml.createElementNS(W[1:-1],'w:br'))
                                n=xml.createElementNS(W[1:-1],'w:t');n.appendChild(xml.createTextNode(line));t.parentNode.appendChild(n)
                raw=xml.toxml(encoding='UTF-8')
            dst.writestr(name,raw)
    return out.getvalue()


def pdf(docx):
    candidates=[os.environ.get('YF_SOFFICE'), shutil.which('soffice'),
                '/Applications/LibreOffice.app/Contents/MacOS/soffice',
                Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override/soffice']
    program=next((str(p) for p in candidates if p and os.access(p,os.X_OK)),None)
    if not program:raise ValueError('生成 PDF 需要服务器配置 LibreOffice。报告仍保留在待审核列表。')
    with tempfile.TemporaryDirectory(prefix='yf-report-') as folder:
        base=Path(folder)
        # Headless LibreOffice can run without access to the account's font cache.
        font=os.environ.get('YF_REPORT_FONT','/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
        if Path(font).is_file():
            font_dir=base/'profile'/'user'/'fonts'
            font_dir.mkdir(parents=True)
            (font_dir/Path(font).name).symlink_to(Path(font).resolve())
        (base/'report.docx').write_bytes(docx)
        try:
            subprocess.run([program,'-env:UserInstallation='+(base/'profile').as_uri(),'--headless','--convert-to','pdf:writer_pdf_Export','--outdir',folder,str(base/'report.docx')],timeout=45,capture_output=True,check=True)
            result=(base/'report.pdf').read_bytes()
        except (OSError,subprocess.SubprocessError) as err:
            raise ValueError('PDF 生成未完成，请检查转换服务后重新审核。') from err
        if not result.startswith(b'%PDF-'):raise ValueError('生成的 PDF 无效')
        return result
