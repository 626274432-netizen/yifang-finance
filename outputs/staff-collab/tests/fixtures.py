"""Generate unissued, fictional documents in the caller's temporary directory."""
import sys,zipfile
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
from reportlab.pdfgen.canvas import Canvas
p=Path(sys.argv[1])
pdf=Canvas(str(p/'sample.pdf'))
pdf.setFont('Helvetica',16)
pdf.drawString(55,760,'FICTIONAL QA ONLY - draft agreement')
pdf.drawString(55,720,'Buyer ID: QADEMO000000000001')
pdf.save()
im=Image.new('RGB',(1250,380),'white')
draw=ImageDraw.Draw(im)
font=ImageFont.truetype('/System/Library/Fonts/STHeiti Medium.ttc',62)
for n,line in enumerate(['隔离演练资料','青禾咨询有限公司','采购合同']):
    draw.text((52,30+n*105),line,font=font,fill='black')
im.save(p/'sample.png')
with zipfile.ZipFile(p/'sample.xlsx','w') as z:
    z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
    z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
    z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="演练" sheetId="1" r:id="rId1"/></sheets></workbook>')
    z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
    z.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>云杉演练有限公司 对账单</t></is></c></row></sheetData></worksheet>')
