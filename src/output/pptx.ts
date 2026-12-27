import { strToU8, zipSync } from 'fflate';
import { columnName, xlsxFile, xml, type CellValue, type SheetColumn } from './xlsx';

/**
 * Penulis PowerPoint tanpa pustaka tambahan. Grafiknya grafik PowerPoint asli dengan lembar datanya, sehingga penerima
 * dapat mengubah warna, angka, dan tulisannya sendiri.
 */
export interface SlideChart {
  kind: 'bar' | 'column' | 'line' | 'pie';
  stacked: boolean;
  categories: string[];
  series: Array<{ name: string; values: Array<number | null> }>;
  percent: boolean;
  format: string;
}

export interface Slide {
  title: string;
  /** Kesimpulan satu kalimat di bawah judul. */
  lead?: string;
  note?: string;
  chart?: SlideChart;
  table?: { columns: string[]; rows: string[][]; numeric: boolean[] };
  figures?: Array<{ label: string; text: string }>;
}

export interface Deck {
  title: string;
  subtitle: string;
  slides: Slide[];
  /** Enam warna grafik, dan tinta serta warna latar slide judul. */
  colors: string[];
  ink: string;
  cover: string;
  font: string;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const hex = (c: string) => c.replace('#', '').toUpperCase().slice(0, 6);
const inch = (n: number) => Math.round(n * 914400);
const box = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${inch(x)}" y="${inch(y)}"/><a:ext cx="${inch(w)}" cy="${inch(h)}"/></a:xfrm>`;
const rels = (list: Array<[string, string, string]>) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const paragraph = (text: string, props = '', run = '') => `<a:p>${props}<a:r><a:rPr lang="en-US"${run} dirty="0"/><a:t>${xml(text)}</a:t></a:r></a:p>`;

/** Kotak teks yang mengisi tempat (placeholder) di tata letaknya, atau kotak bebas dengan ukuran sendiri. */
function shape(id: number, name: string, text: string, o: { ph?: string; at?: [number, number, number, number]; size?: number; bold?: boolean; color?: string; align?: 'l' | 'r' | 'ctr' }): string {
  const style = `${o.size ? ` sz="${o.size * 100}"` : ''}${o.bold ? ' b="1"' : ''}`;
  const fill = o.color ? `<a:solidFill><a:schemeClr val="${o.color}"/></a:solidFill>` : '';
  const run = `<a:p>${o.align ? `<a:pPr algn="${o.align}"/>` : ''}<a:r><a:rPr lang="en-US"${style} dirty="0">${fill}${o.ph ? '' : '<a:latin typeface="+mn-lt"/>'}</a:rPr><a:t>${xml(text)}</a:t></a:r></a:p>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvSpPr${o.ph ? '><a:spLocks noGrp="1"/></p:cNvSpPr>' : ' txBox="1"/>'}<p:nvPr>${o.ph ? `<p:ph ${o.ph}/>` : ''}</p:nvPr></p:nvSpPr><p:spPr>${o.at ? `${box(...o.at)}${o.ph ? '' : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>'}` : ''}</p:spPr><p:txBody><a:bodyPr${o.ph ? '' : ' wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"'}><a:normAutofit/></a:bodyPr><a:lstStyle/>${run}</p:txBody></p:sp>`;
}

function chartXml(c: SlideChart): string {
  const n = c.categories.length;
  const cats = c.kind === 'bar' ? [...c.categories].reverse() : c.categories;
  const flip = <T,>(v: T[]) => (c.kind === 'bar' ? [...v].reverse() : v);
  const ref = (col: string) => `Sheet1!$${col}$2:$${col}$${n + 1}`;
  const labels = n <= 26 && c.series.length === 1;
  const text = (size: number, color = 'tx2') => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size * 100}"><a:solidFill><a:schemeClr val="${color}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const cat = `<c:cat><c:strRef><c:f>${ref('A')}</c:f><c:strCache><c:ptCount val="${n}"/>${cats.map((x, i) => `<c:pt idx="${i}"><c:v>${xml(x)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat>`;
  const off = '<c:showLegendKey val="0"/>';
  const show = (value: boolean, cat2 = false, percent = false) => `${off}<c:showVal val="${value ? 1 : 0}"/><c:showCatName val="${cat2 ? 1 : 0}"/><c:showSerName val="0"/><c:showPercent val="${percent ? 1 : 0}"/><c:showBubbleSize val="0"/>`;
  const series = c.series
    .map((s, i) => {
      const col = columnName(i + 1);
      // Enam warna pertama dari palet; yang ketujuh dan seterusnya abu-abu, supaya tidak ada warna yang berulang.
      const fill = `<a:solidFill><a:schemeClr val="${i < 6 ? `accent${i + 1}` : i % 2 ? 'tx2' : 'bg2'}"/></a:solidFill>`;
      const look = c.kind === 'line' ? `<c:spPr><a:ln w="28575" cap="rnd">${fill}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>` : c.kind === 'pie' ? '' : `<c:spPr>${fill}</c:spPr><c:invertIfNegative val="0"/>`;
      const points = c.kind === 'pie' ? cats.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:schemeClr val="accent${(k % 6) + 1}"/></a:solidFill><a:ln w="19050"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('') : '';
      const dl = labels && c.kind !== 'line' ? `<c:dLbls><c:numFmt formatCode="${xml(c.format)}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${text(n > 16 ? 10 : 12, 'tx1')}${c.kind === 'pie' ? '<c:dLblPos val="outEnd"/>' : '<c:dLblPos val="outEnd"/>'}${c.kind === 'pie' ? show(false, true, true) : show(true)}</c:dLbls>` : '';
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xml(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>${look}${points}${dl}${cat}<c:val><c:numRef><c:f>${ref(col)}</c:f><c:numCache><c:formatCode>${xml(c.format)}</c:formatCode><c:ptCount val="${n}"/>${flip(s.values).map((v, k) => (v === null ? '' : `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numCache></c:numRef></c:val>${c.kind === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
    })
    .join('');
  const line = (color: string) => `<c:spPr><a:ln w="9525"><a:solidFill><a:schemeClr val="${color}"/></a:solidFill></a:ln></c:spPr>`;
  const axes = `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${c.kind === 'bar' ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${line('bg2')}${text(n > 16 && c.kind === 'bar' ? 10 : 12)}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${labels && c.kind !== 'line' ? 1 : 0}"/><c:axPos val="${c.kind === 'bar' ? 'b' : 'l'}"/>${labels && c.kind !== 'line' ? '' : `<c:majorGridlines>${line('bg2')}</c:majorGridlines>`}<c:numFmt formatCode="${xml(c.percent ? '0%' : c.format)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${text(12)}<c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="${c.kind === 'line' ? 'midCat' : 'between'}"/></c:valAx>`;
  const plot =
    c.kind === 'pie'
      ? `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
      : c.kind === 'line'
        ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>${axes}`
        : `<c:barChart><c:barDir val="${c.kind === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${c.stacked ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}<c:gapWidth val="${n > 12 ? 40 : 70}"/>${c.stacked ? '<c:overlap val="100"/>' : ''}<c:axId val="111"/><c:axId val="222"/></c:barChart>${axes}`;
  return `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}</c:plotArea>${c.series.length > 1 ? `<c:legend><c:legendPos val="t"/><c:overlay val="0"/>${text(12)}</c:legend>` : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}

function chartBook(c: SlideChart): Uint8Array {
  const order = c.categories.map((_, i) => (c.kind === 'bar' ? c.categories.length - 1 - i : i));
  const columns: SheetColumn[] = [{ label: ' ', dataType: 'text' }, ...c.series.map((s): SheetColumn => ({ label: s.name, dataType: 'decimal', format: { kind: c.percent ? 'percent' : 'auto' } }))];
  return xlsxFile([{ name: 'Sheet1', columns, rows: order.map((i): CellValue[] => [c.categories[i]!, ...c.series.map((s) => s.values[i] ?? null)]) }]);
}

function tableXml(id: number, t: NonNullable<Slide['table']>, at: [number, number, number, number]): string {
  const [x, y, w] = at;
  const share = t.columns.map((c, j) => Math.max(8, Math.min(34, c.length, 30), ...t.rows.map((r) => Math.min(34, (r[j] ?? '').length))));
  const sum = share.reduce((a, b) => a + b, 0);
  const row = 0.34;
  // Teks yang melebihi kolomnya menambah baris; yang tidak lagi muat di slide tidak ditulis.
  const lines = (r: string[]) => Math.max(1, ...r.map((v, j) => Math.ceil((v.length * 0.088) / Math.max(0.4, (share[j]! / sum) * w - 0.12))));
  const kept: string[][] = [];
  let used = row * lines(t.columns);
  for (const r of t.rows) {
    used += row + (lines(r) - 1) * 0.19;
    if (used > at[3]) break;
    kept.push(r);
  }
  const edge = (tag: string, color: string, wide: number) => `<a:${tag} w="${wide}"><a:solidFill><a:schemeClr val="${color}"/></a:solidFill></a:${tag}>`;
  const none = (tag: string) => `<a:${tag} w="0"><a:noFill/></a:${tag}>`;
  const cell = (text: string, j: number, head: boolean) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${text ? `<a:p><a:pPr algn="${t.numeric[j] ? 'r' : 'l'}"/><a:r><a:rPr lang="en-US" sz="1200"${head ? ' b="1"' : ''} dirty="0"><a:solidFill><a:schemeClr val="${head ? 'tx2' : 'tx1'}"/></a:solidFill></a:rPr><a:t>${xml(text)}</a:t></a:r></a:p>` : '<a:p><a:endParaRPr lang="en-US" sz="1200"/></a:p>'}</a:txBody><a:tcPr marL="0" marR="${inch(0.12)}" marT="${inch(0.04)}" marB="${inch(0.04)}" anchor="ctr">${none('lnL')}${none('lnR')}${none('lnT')}${edge('lnB', head ? 'tx1' : 'bg2', head ? 12700 : 6350)}<a:noFill/></a:tcPr></a:tc>`;
  const line = (cells: string[], head: boolean) => `<a:tr h="${inch(row)}">${cells.map((c, j) => cell(c, j, head)).join('')}</a:tr>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${inch(x)}" y="${inch(y)}"/><a:ext cx="${inch(w)}" cy="${inch(row * (kept.length + 1))}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${share.map((s) => `<a:gridCol w="${Math.round((s / sum) * inch(w))}"/>`).join('')}</a:tblGrid>${line(t.columns, true)}${kept.map((r) => line(r, false)).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

const M = 0.65;
const W = 13.333 - 2 * M;

export function pptxFile(deck: Deck): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const put = (name: string, text: string) => (files[name] = strToU8(text));
  const types: string[] = [];
  const slides: Array<{ xml: string; rels: Array<[string, string, string]> }> = [];
  slides.push({
    xml: `<p:sld ${NS}><p:cSld><p:spTree>${TREE}${shape(2, 'Title', deck.title, { ph: 'type="ctrTitle"' })}${shape(3, 'Subtitle', deck.subtitle, { ph: 'type="subTitle" idx="1"' })}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    rels: [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']],
  });
  let charts = 0;
  for (const s of deck.slides) {
    const list: Array<[string, string, string]> = [['rId1', 'slideLayout', '../slideLayouts/slideLayout2.xml']];
    const parts = [shape(2, 'Title', s.title, { ph: 'type="title"' })];
    if (s.lead) parts.push(shape(3, 'Conclusion', s.lead, { ph: 'type="body" idx="1"' }));
    const top = s.lead ? 2.05 : 1.45;
    const height = 6.75 - top;
    if (s.figures?.length) {
      const f = s.figures.slice(0, 8);
      const cols = Math.min(4, f.length);
      f.forEach((x, i) => {
        const at = { x: M + (i % cols) * (W / cols), y: top + 0.35 + Math.floor(i / cols) * 1.9 };
        parts.push(shape(10 + i * 2, 'Figure', x.text, { at: [at.x, at.y, W / cols - 0.25, 0.8], size: 38, bold: true, color: 'tx1' }), shape(11 + i * 2, 'Label', x.label, { at: [at.x, at.y + 0.82, W / cols - 0.25, 0.6], size: 14, color: 'tx2' }));
      });
    } else if (s.chart && s.chart.series.length) {
      const k = ++charts;
      list.push(['rId2', 'chart', `../charts/chart${k}.xml`]);
      put(`ppt/charts/chart${k}.xml`, chartXml(s.chart));
      put(`ppt/charts/_rels/chart${k}.xml.rels`, rels([['rId1', 'package', `../embeddings/data${k}.xlsx`]]));
      files[`ppt/embeddings/data${k}.xlsx`] = chartBook(s.chart);
      types.push(`<Override PartName="/ppt/charts/chart${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
      parts.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart" descr="${xml(s.title)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${inch(M)}" y="${inch(top)}"/><a:ext cx="${inch(W)}" cy="${inch(height)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>`);
    } else if (s.table) parts.push(tableXml(4, s.table, [M, top, W, height]));
    if (s.note) parts.push(shape(5, 'Note', s.note, { ph: 'type="body" idx="2" sz="quarter"' }));
    slides.push({ xml: `<p:sld ${NS}><p:cSld><p:spTree>${TREE}${parts.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`, rels: list });
  }
  slides.forEach((s, i) => {
    put(`ppt/slides/slide${i + 1}.xml`, HEAD + s.xml);
    put(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(s.rels));
  });
  // Tema, induk, dan dua tata letak: judul, dan judul dengan kesimpulan.
  const color = (tag: string, c: string) => `<a:${tag}><a:srgbClr val="${hex(c)}"/></a:${tag}>`;
  const accents = Array.from({ length: 6 }, (_, i) => color(`accent${i + 1}`, deck.colors[i % deck.colors.length]!)).join('');
  const face = `<a:latin typeface="${xml(deck.font)}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  put(
    'ppt/theme/theme1.xml',
    `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="NusaBI"><a:themeElements><a:clrScheme name="NusaBI">${color('dk1', deck.ink)}${color('lt1', '#FFFFFF')}${color('dk2', '#55524F')}${color('lt2', '#DAD8D2')}${accents}${color('hlink', deck.colors[0]!)}${color('folHlink', deck.colors[1] ?? deck.colors[0]!)}</a:clrScheme><a:fontScheme name="NusaBI"><a:majorFont>${face}</a:majorFont><a:minorFont>${face}</a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
  );
  const level = (size: number, bold: boolean, clr: string) => `<a:lvl1pPr marL="0" indent="0" algn="l"><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/><a:defRPr sz="${size * 100}" b="${bold ? 1 : 0}"><a:solidFill><a:schemeClr val="${clr}"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>`;
  const place = (id: number, name: string, ph: string, at: [number, number, number, number], anchor: string, size: number, bold: boolean, clr: string, sample: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${box(...at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle>${level(size, bold, clr)}</a:lstStyle>${paragraph(sample)}</p:txBody></p:sp>`;
  put(
    'ppt/slideLayouts/slideLayout1.xml',
    `${HEAD}<p:sldLayout ${NS} type="title" preserve="1"><p:cSld name="Cover"><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(deck.cover)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}${place(2, 'Title', 'type="ctrTitle"', [0.9, 2.1, 11.2, 1.9], 'b', 44, true, 'tx1', 'Title')}${place(3, 'Subtitle', 'type="subTitle" idx="1"', [0.9, 4.2, 11.2, 1.1], 't', 20, false, 'tx1', 'Subtitle')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  put(
    'ppt/slideLayouts/slideLayout2.xml',
    `${HEAD}<p:sldLayout ${NS} preserve="1" userDrawn="1"><p:cSld name="Finding"><p:spTree>${TREE}${place(2, 'Title', 'type="title"', [M, 0.42, W, 0.85], 'b', 28, true, 'tx1', 'Title')}${place(3, 'Conclusion', 'type="body" idx="1"', [M, 1.36, W, 0.6], 't', 16, false, 'tx1', 'Conclusion')}${place(4, 'Note', 'type="body" idx="2" sz="quarter"', [M, 6.85, W, 0.4], 't', 11, false, 'tx2', 'Note')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  for (const i of [1, 2]) put(`ppt/slideLayouts/_rels/slideLayout${i}.xml.rels`, rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  put(
    'ppt/slideMasters/slideMaster1.xml',
    `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${TREE}${place(2, 'Title', 'type="title"', [M, 0.42, W, 0.85], 'b', 28, true, 'tx1', 'Title')}${place(3, 'Text', 'type="body" idx="1"', [M, 1.45, W, 5.2], 't', 16, false, 'tx1', 'Text')}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(28, true, 'tx1')}</p:titleStyle><p:bodyStyle>${level(16, false, 'tx1')}</p:bodyStyle><p:otherStyle>${level(16, false, 'tx1')}</p:otherStyle></p:txStyles></p:sldMaster>`,
  );
  put('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'slideLayout', '../slideLayouts/slideLayout2.xml'], ['rId3', 'theme', '../theme/theme1.xml']]));
  put('ppt/presentation.xml', `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${inch(13.333)}" cy="${inch(7.5)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  put('ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...slides.map((_, i): [string, string, string] => [`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`])]));
  put('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(deck.title)}</dc:title><dc:creator>NusaBI</dc:creator></cp:coreProperties>`);
  put('docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>NusaBI</Application></Properties>`);
  put('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml']]));
  const main = 'application/vnd.openxmlformats-officedocument.presentationml';
  put('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><Override PartName="/ppt/presentation.xml" ContentType="${main}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${main}.slideMaster+xml"/>${[1, 2].map((i) => `<Override PartName="/ppt/slideLayouts/slideLayout${i}.xml" ContentType="${main}.slideLayout+xml"/>`).join('')}${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${main}.slide+xml"/>`).join('')}<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${types.join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  // Jenis isi harus menjadi berkas pertama di paket.
  const { '[Content_Types].xml': first, ...rest } = files;
  return zipSync({ '[Content_Types].xml': first!, ...rest }, { level: 6 });
}
