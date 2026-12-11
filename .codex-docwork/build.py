import json
import re
import sys
from copy import deepcopy
from pathlib import Path
from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.shared import Inches, Pt

root = Path(__file__).resolve().parent.parent
work = root / '.codex-docwork'
out = root / 'ПЗ 15 и 16 — Smart Restaurant'
out.mkdir(exist_ok=True)
repo = 'https://github.com/S4CBS/smart-restaurant/blob/2ba03e2bb87ff16a6ff67adf0492e5d5bd45b779'
refs = {'repo': repo, 'spec': repo + '/2026-09-27-smart-restaurant-design.md',
        'ci': 'https://github.com/S4CBS/smart-restaurant/actions/runs/47205382879'}
links = re.compile(r'\[([^\]]+)\]\((https?://[^\s)]+)\)')

def hyperlink(p, label, url):
    a = OxmlElement('w:hyperlink')
    a.set(qn('r:id'), p.part.relate_to(url, RELATIONSHIP_TYPE.HYPERLINK, is_external=True))
    run = OxmlElement('w:r')
    props = OxmlElement('w:rPr')
    color = OxmlElement('w:color')
    color.set(qn('w:val'), '164C76')
    props.append(color)
    underline = OxmlElement('w:u')
    underline.set(qn('w:val'), 'single')
    props.append(underline)
    run.append(props)
    t = OxmlElement('w:t')
    t.text = label
    run.append(t)
    a.append(run)
    p._p.append(a)

def fill(p, value, replace=False):
    for key, target in refs.items():
        value = value.replace('{' + key + '}', target)
    font = None
    if replace:
        formatted = next((r for r in p.runs if r.text.strip()), None)
        if formatted is not None and formatted._r.rPr is not None:
            font = deepcopy(formatted._r.rPr)
        p.clear()
    def plain(s):
        if s:
            r = p.add_run(s)
            if font is not None:
                r._r.insert(0, deepcopy(font))
    position = 0
    for match in links.finditer(value):
        plain(value[position:match.start()])
        hyperlink(p, *match.groups())
        position = match.end()
    plain(value[position:])

def add(d, kind, value):
    style = {'h1':'Материал — раздел', 'h2':'Материал — подраздел', 'p':'Материал — текст'}[kind]
    paragraph = d.add_paragraph(style=style)
    fill(paragraph, value)
    return paragraph

def setup(d):
    for name, size, bold in [('Материал — раздел', 15, True), ('Материал — подраздел', 13, True), ('Материал — текст', 12, False)]:
        st = d.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
        st.font.name = 'Times New Roman'
        st.font.size = Pt(size)
        st.font.bold = bold
        st.paragraph_format.space_before = Pt(8 if bold else 0)
        st.paragraph_format.space_after = Pt(5)
        st.paragraph_format.keep_with_next = bold
        st.paragraph_format.line_spacing = 1.12

def process(name, data):
    d = Document(root / name)
    setup(d)
    for index, value in data.get('paragraphs', data.get('replace', [])):
        fill(d.paragraphs[index], value, True)
    for tab, row, col, value in data.get('cells', []):
        table = d.tables[tab]
        while len(table.rows) <= row:
            table.add_row()
        cell = table.cell(row,col)
        fill(cell.paragraphs[0], value, True)
        for extra in cell.paragraphs[1:]:
            extra.clear()
    widths = {}
    if 'Раздаточные' in name and '№16' in name:
        widths = {3: (2.12,1.52,3.05), 4: (2.35,4.34), 5: (1.51,1.25,1.86,2.07),
                  6: (.40,1.30,1.05,1.45,2.49), 7: (3.45,3.24)}
    if 'Раздаточные' in name and '№15' in name:
        widths = {2: (.44,.89,2.45,.95,.85,1.11), 3: (.44,2.05,.82,.83,1.22,1.33),
                  17: (.46,1.12,.91,2.42,1.78)}
    for index, values in widths.items():
        table = d.tables[index]
        table.autofit = False
        for column, width in zip(table.columns, values, strict=True):
            column.width = Inches(width)
        for row in table.rows:
            for cell, width in zip(row.cells, values, strict=True):
                cell.width = Inches(width)
    for title, table in data.get('after_tables', []):
        raise ValueError(title)
    for i, (kind, value) in enumerate(data.get('append', [])):
        paragraph = add(d, kind, value)
        if i == 0:
            paragraph.paragraph_format.page_break_before = True
    for specification in data.get('tables', []):
        add(d, 'h2', specification['title'])
        rows = specification['rows']
        t = d.add_table(rows=0, cols=len(rows[0]))
        try:
            t.style = 'Table Grid'
        except KeyError:
            pass
        for i, row in enumerate(rows):
            r = t.add_row()
            if i == 0:
                r._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
            for c, value in zip(r.cells, row, strict=True):
                p = c.paragraphs[0]
                p.style = 'Материал — текст'
                fill(p, value)
                if i == 0:
                    for run in p.runs:
                        run.bold = True
    target = out / name
    d.save(target)
    check = Document(target)
    assert check.paragraphs
    assert len(check.tables) >= len(Document(root / name).tables)
    print(target)

if __name__ == '__main__':
    for key in sys.argv[1:] or ['pz', 'p13', 'p15', 'p16']:
        if key == 'pz':
            append = []
            for line in (work / 'pz.md').read_text(encoding='utf-8').splitlines():
                if not line:
                    continue
                level, _, value = line.partition(' ')
                append.append(({'#':'h1','##':'h2','###':'h2'}[level], value) if level.startswith('#') else ('p',line))
            process('СОДЕРЖАНИЕ ПЗ (1).docx', {'append':append})
        else:
            for name,data in json.loads((work / (key + '.json')).read_text(encoding='utf-8-sig')).items():
                process(name, data)
