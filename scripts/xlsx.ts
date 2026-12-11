import { deflateRawSync, crc32 } from 'node:zlib'
import { writeFileSync } from 'node:fs'

/**
 * 写 .xlsx。零依赖 —— 一个 xlsx 就是个 zip 装了几份 XML，全部内容在内存里。
 *
 * 为什么不复用 `src/zip.ts`：那个是**流式**的，为几百 MB 的 mp4 设计，
 * 用数据描述符（bit 3）把 CRC 补在数据后面，因为它不想把文件读两遍。
 * 这儿的每份 XML 都是几 KB、本来就在内存里，CRC 直接算得出来 ——
 * 于是能写标准本地头（不置 bit 3），那是 Excel 最不容易挑刺的形状。
 * 两个模块解决的不是同一个问题，合并只会让两边都变难读。
 *
 * ⚠️ **sheet 里的元素顺序是 schema 硬性规定的**，写错顺序 Excel 报「文件已损坏」，
 * 而且不告诉你错在哪。顺序见 `sheetXml()` 里的注释，别调换。
 */

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const XMLNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CNS = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const ANS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const XNS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

// ── 类型 ──────────────────────────────────────────────

export interface StyleDef {
  font?: { sz?: number; b?: boolean; i?: boolean; color?: string; name?: string }
  /** 实色填充，6 位十六进制不带 # */
  fill?: string
  align?: { h?: 'left' | 'center' | 'right'; v?: 'top' | 'center' | 'bottom'; wrap?: boolean }
  /** Excel 数字格式串，例如 `"¥"#,##0.000` */
  numFmt?: string
  border?: { top?: string; bottom?: string; left?: string; right?: string }
}

export interface Cell {
  v: string | number
  /** cellXfs 下标 —— 也就是传给 `write()` 的 styles 数组的下标 + 1（0 号留给默认样式） */
  s?: number
}

export interface Chart {
  /** 锚点：[起始列, 起始行, 结束列, 结束行]，都是 0 基 */
  anchor: [number, number, number, number]
  title: string
  /** 分类轴取哪一段，A1 形式（不含表名） */
  cats: string
  series: { name: string; ref: string; color: string }[]
  /** 值轴的数字格式 */
  numFmt?: string
  /** 条形方向。`bar` 是横条，长名字用它才读得下 */
  dir?: 'col' | 'bar'
}

export interface Sheet {
  name: string
  /** 每列宽度（字符数）。给几个算几个 */
  cols?: number[]
  rows: (Cell | null)[][]
  /** 合并区，A1 形式，例如 `A1:F1` */
  merges?: string[]
  /** 冻结到第几行 / 第几列（0 = 不冻） */
  freeze?: { rows?: number; cols?: number }
  /** 数据条。`ref` 是区域，`color` 是 6 位十六进制 */
  databars?: { ref: string; color: string; min?: number; max?: number }[]
  charts?: Chart[]
  /** 关掉网格线。表本身画了边框时开着只会更花 */
  hideGrid?: boolean
}

// ── 样式表 ────────────────────────────────────────────

function stylesXml(defs: StyleDef[]): string {
  const numFmts: string[] = []
  const fonts = ['<font><sz val="11"/><color rgb="FF151922"/><name val="等线"/></font>']
  // 头两格是规范硬性要求的：必须是 none 和 gray125，顺序不能换
  const fills = ['<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>']
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>']
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']

  const idx = (arr: string[], x: string) => {
    const i = arr.indexOf(x)
    return i >= 0 ? i : arr.push(x) - 1
  }

  for (const d of defs) {
    let numFmtId = 0
    if (d.numFmt) {
      const i = numFmts.findIndex((s) => s.includes(`formatCode="${esc(d.numFmt!)}"`))
      if (i >= 0) numFmtId = 164 + i
      else {
        numFmtId = 164 + numFmts.length
        numFmts.push(`<numFmt numFmtId="${numFmtId}" formatCode="${esc(d.numFmt)}"/>`)
      }
    }
    const f = d.font ?? {}
    const fontId = idx(fonts, '<font>'
      + `<sz val="${f.sz ?? 11}"/>`
      + (f.b ? '<b/>' : '') + (f.i ? '<i/>' : '')
      + `<color rgb="FF${f.color ?? '151922'}"/>`
      + `<name val="${f.name ?? '等线'}"/></font>`)
    const fillId = d.fill
      ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${d.fill}"/><bgColor indexed="64"/></patternFill></fill>`)
      : 0
    const b = d.border
    const borderId = b
      ? idx(borders, '<border>'
        + (b.left ? `<left style="thin"><color rgb="FF${b.left}"/></left>` : '<left/>')
        + (b.right ? `<right style="thin"><color rgb="FF${b.right}"/></right>` : '<right/>')
        + (b.top ? `<top style="thin"><color rgb="FF${b.top}"/></top>` : '<top/>')
        + (b.bottom ? `<bottom style="thin"><color rgb="FF${b.bottom}"/></bottom>` : '<bottom/>')
        + '<diagonal/></border>')
      : 0
    const a = d.align
    xfs.push(`<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"`
      + ` applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${a ? ' applyAlignment="1"' : ''}>`
      + (a ? `<alignment${a.h ? ` horizontal="${a.h}"` : ''}${a.v ? ` vertical="${a.v}"` : ''}${a.wrap ? ' wrapText="1"' : ''}/>` : '')
      + '</xf>')
  }

  return head + `<styleSheet xmlns="${XMLNS}">`
    + (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.join('')}</numFmts>` : '')
    + `<fonts count="${fonts.length}">${fonts.join('')}</fonts>`
    + `<fills count="${fills.length}">${fills.join('')}</fills>`
    + `<borders count="${borders.length}">${borders.join('')}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '</styleSheet>'
}

// ── 工作表 ────────────────────────────────────────────

const colName = (n: number): string => {
  let s = ''
  for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s
  return s
}

function sheetXml(sh: Sheet, hasDrawing: boolean): string {
  const rows = sh.rows.map((cells, r) => {
    const cs = cells.map((c, i) => {
      if (c === null || c === undefined) return ''
      const ref = colName(i) + (r + 1)
      const s = c.s ? ` s="${c.s}"` : ''
      return typeof c.v === 'number'
        ? `<c r="${ref}"${s}><v>${c.v}</v></c>`
        : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(String(c.v))}</t></is></c>`
    }).join('')
    return cs ? `<row r="${r + 1}">${cs}</row>` : ''
  }).join('')

  const lastCol = colName(Math.max(1, ...sh.rows.map((r) => r.length)) - 1)
  const fz = sh.freeze
  const pane = fz && (fz.rows || fz.cols)
    ? `<pane${fz.cols ? ` xSplit="${fz.cols}"` : ''}${fz.rows ? ` ySplit="${fz.rows}"` : ''}`
      + ` topLeftCell="${colName(fz.cols ?? 0)}${(fz.rows ?? 0) + 1}" activePane="bottomRight" state="frozen"/>`
      + `<selection pane="bottomRight"/>`
    : ''

  // ⚠️ 下面这个顺序是 schema 定死的，调换任何两块都会让 Excel 判定文件损坏
  return head + `<worksheet xmlns="${XMLNS}" xmlns:r="${RNS}">`
    + `<dimension ref="A1:${lastCol}${Math.max(1, sh.rows.length)}"/>`
    + `<sheetViews><sheetView workbookViewId="0"${sh.hideGrid ? ' showGridLines="0"' : ''}>${pane}</sheetView></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="16"/>'
    + (sh.cols?.length
      ? `<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '')
    + `<sheetData>${rows}</sheetData>`
    + (sh.merges?.length
      ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '')
    + (sh.databars ?? []).map((d, i) =>
      `<conditionalFormatting sqref="${d.ref}"><cfRule type="dataBar" priority="${i + 1}"><dataBar>`
      + `<cfvo type="num" val="${d.min ?? 0}"/>`
      + (d.max !== undefined ? `<cfvo type="num" val="${d.max}"/>` : '<cfvo type="max"/>')
      + `<color rgb="FF${d.color}"/></dataBar></cfRule></conditionalFormatting>`).join('')
    + (hasDrawing ? '<drawing r:id="rIdDr"/>' : '')
    + '</worksheet>'
}

// ── 图表 ──────────────────────────────────────────────

function chartXml(ch: Chart, sheetName: string): string {
  // 表名一律用单引号包住 —— 中文名不加引号在部分版本里解析不出来
  const q = `'${sheetName.replace(/'/g, "''")}'`
  const CAT = 111111111, VAL = 222222222
  const dir = ch.dir ?? 'col'
  const ser = ch.series.map((s, i) =>
    `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>`
    + `<c:tx><c:v>${esc(s.name)}</c:v></c:tx>`
    + `<c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill></c:spPr>`
    + `<c:cat><c:strRef><c:f>${q}!${ch.cats}</c:f></c:strRef></c:cat>`
    + `<c:val><c:numRef><c:f>${q}!${s.ref}</c:f></c:numRef></c:val>`
    + '</c:ser>').join('')

  const axTxt = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"/></a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr>'

  return head + `<c:chartSpace xmlns:c="${CNS}" xmlns:a="${ANS}" xmlns:r="${RNS}"><c:chart>`
    + '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1100" b="1"/></a:pPr>'
    + `<a:r><a:rPr lang="zh-CN" sz="1100" b="1"/><a:t>${esc(ch.title)}</a:t></a:r></a:p></c:rich></c:tx>`
    + '<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>'
    + '<c:plotArea><c:layout/>'
    + `<c:barChart><c:barDir val="${dir}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}`
    + `<c:gapWidth val="60"/><c:overlap val="-8"/><c:axId val="${CAT}"/><c:axId val="${VAL}"/></c:barChart>`
    + `<c:catAx><c:axId val="${CAT}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>`
    + `<c:axPos val="${dir === 'bar' ? 'l' : 'b'}"/><c:tickLblPos val="nextTo"/>${axTxt}`
    + `<c:crossAx val="${VAL}"/></c:catAx>`
    + `<c:valAx><c:axId val="${VAL}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>`
    + `<c:axPos val="${dir === 'bar' ? 'b' : 'l'}"/>`
    + '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="E1E5EB"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>'
    + `<c:numFmt formatCode="${esc(ch.numFmt ?? 'General')}" sourceLinked="0"/><c:tickLblPos val="nextTo"/>${axTxt}`
    + `<c:crossAx val="${CAT}"/></c:valAx></c:plotArea>`
    + (ch.series.length > 1
      ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${axTxt}</c:legend>`
      : '')
    + '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>'
}

function drawingXml(charts: Chart[], firstRid: number): string {
  return head + `<xdr:wsDr xmlns:xdr="${XNS}" xmlns:a="${ANS}" xmlns:r="${RNS}">`
    + charts.map((c, i) => {
      const [c1, r1, c2, r2] = c.anchor
      const pt = (col: number, row: number) =>
        `<xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff>`
      return '<xdr:twoCellAnchor>'
        + `<xdr:from>${pt(c1, r1)}</xdr:from><xdr:to>${pt(c2, r2)}</xdr:to>`
        + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>`
        + `<xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
        + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
        + `<a:graphic><a:graphicData uri="${CNS}">`
        + `<c:chart xmlns:c="${CNS}" xmlns:r="${RNS}" r:id="rId${firstRid + i}"/>`
        + '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>'
    }).join('') + '</xdr:wsDr>'
}

// ── ZIP ───────────────────────────────────────────────

interface Part { name: string; body: Buffer }

function zip(parts: Part[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  // 时间戳固定成 2020-01-01 —— 同样的输入要打出同样的字节，
  // 不然每跑一次 git 都看见一个「变了但没变」的二进制 diff
  const TIME = 0, DATE = ((2020 - 1980) << 9) | (1 << 5) | 1

  for (const p of parts) {
    const name = Buffer.from(p.name, 'utf8')
    const comp = deflateRawSync(p.body, { level: 9 })
    const crc = crc32(p.body)

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)      // bit 11：文件名是 UTF-8
    lh.writeUInt16LE(8, 8)           // deflate
    lh.writeUInt16LE(TIME, 10); lh.writeUInt16LE(DATE, 12)
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18)
    lh.writeUInt32LE(p.body.length, 22); lh.writeUInt16LE(name.length, 26)
    locals.push(lh, name, comp)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10)
    ch.writeUInt16LE(TIME, 12); ch.writeUInt16LE(DATE, 14)
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20)
    ch.writeUInt32LE(p.body.length, 24); ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(offset, 42)
    centrals.push(ch, name)

    offset += 30 + name.length + comp.length
  }

  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(parts.length, 8); eocd.writeUInt16LE(parts.length, 10)
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

// ── 出口 ──────────────────────────────────────────────

export function write(path: string, sheets: Sheet[], styles: StyleDef[], title = ''): void {
  const parts: Part[] = []
  const add = (name: string, xml: string) => parts.push({ name, body: Buffer.from(xml, 'utf8') })

  const drawn = sheets.map((s) => (s.charts?.length ?? 0) > 0)
  const overrides: string[] = []
  let chartNo = 0

  sheets.forEach((sh, i) => {
    add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh, drawn[i]))
    overrides.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    if (!drawn[i]) return

    const dn = i + 1
    const rels: string[] = []
    sh.charts!.forEach((c, j) => {
      chartNo++
      add(`xl/charts/chart${chartNo}.xml`, chartXml(c, sh.name))
      overrides.push(`<Override PartName="/xl/charts/chart${chartNo}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`)
      rels.push(`<Relationship Id="rId${j + 1}" Type="${RNS}/chart" Target="../charts/chart${chartNo}.xml"/>`)
    })
    add(`xl/drawings/drawing${dn}.xml`, drawingXml(sh.charts!, 1))
    overrides.push(`<Override PartName="/xl/drawings/drawing${dn}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`)
    add(`xl/drawings/_rels/drawing${dn}.xml.rels`,
      head + `<Relationships xmlns="${RNS}">${rels.join('')}</Relationships>`)
    add(`xl/worksheets/_rels/sheet${dn}.xml.rels`,
      head + `<Relationships xmlns="${RNS}">`
      + `<Relationship Id="rIdDr" Type="${RNS}/drawing" Target="../drawings/drawing${dn}.xml"/></Relationships>`)
  })

  add('xl/styles.xml', stylesXml(styles))
  add('xl/workbook.xml', head + `<workbook xmlns="${XMLNS}" xmlns:r="${RNS}"><sheets>`
    + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
    + '</sheets></workbook>')
  add('xl/_rels/workbook.xml.rels', head + `<Relationships xmlns="${RNS}">`
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RNS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${sheets.length + 1}" Type="${RNS}/styles" Target="styles.xml"/></Relationships>`)
  add('docProps/core.xml', head
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"'
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/">'
    + `<dc:title>${esc(title)}</dc:title></cp:coreProperties>`)
  add('_rels/.rels', head + `<Relationships xmlns="${RNS}">`
    + `<Relationship Id="rId1" Type="${RNS}/officeDocument" Target="xl/workbook.xml"/>`
    + `<Relationship Id="rId2" Type="${RNS}/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`)
  add('[Content_Types].xml', head
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + overrides.join('') + '</Types>')

  writeFileSync(path, zip(parts))
}

/** 便利函数：造一个带样式的格 */
export const cell = (v: string | number, s?: number): Cell => ({ v, s })
