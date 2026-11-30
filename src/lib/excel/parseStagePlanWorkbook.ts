import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'

export type StagePlanProfile = 'extruder-machine' | 'fiber-demand-matrix' | 'warping-work-order' | 'pallet-dated' | 'packing-guide'
export type ImportedStagePlanRow = {
  sourceKey: string
  sourceSheet: string
  sourceRow: number
  planDate: string | null
  machineLabel: string | null
  orderRef: string | null
  displayData: Record<string, unknown>
  warnings: string[]
}
export type StagePlanParseResult = {
  stage: 'extruder' | 'warping' | 'packing'
  profile: StagePlanProfile
  scopeKey: string
  displayScopeKey?: string
  fileName: string
  sourceSheets: string[]
  availableSheets: string[]
  skippedSheets?: string[]
  rows: ImportedStagePlanRow[]
  datedCount?: number
  undatedCount?: number
  warnings: string[]
  needsSheetSelection?: boolean
}

const text = (value: unknown) => value == null ? '' : String(value).trim()
const normalized = (value: unknown) => text(value).replace(/\s+/g, ' ').toUpperCase()
const jsonValue = (value: unknown): unknown => value instanceof Date ? value.toISOString() : typeof value === 'number' || typeof value === 'boolean' || value == null ? value : String(value)
const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts.map(value => String(value ?? '').trim()))).digest('hex')
const readWorkbook = (buffer: Buffer) => XLSX.read(buffer, { type: 'buffer', cellDates: false, cellNF: true })

function formatDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function serialDate(value: unknown, date1904 = false): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
  if (typeof value === 'number' && value >= 35_000 && value <= 65_000) {
    const parsed = XLSX.SSF.parse_date_code(value, { date1904 })
    if (parsed?.y && parsed.m && parsed.d) return formatDate(parsed.y, parsed.m, parsed.d)
  }
  if (typeof value !== 'string') return null
  const source = value.trim()
  let match = source.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (match) return formatDate(Number(match[1]), Number(match[2]), Number(match[3]))
  match = source.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (match) return formatDate(Number(match[3]), Number(match[2]), Number(match[1]))
  return null
}

function parseDayMonthName(value: unknown, year: number, sheetMonth: number, date1904 = false): string | null {
  const direct = serialDate(value, date1904)
  if (direct) return direct
  const match = text(value).match(/^(\d{1,2})[- ]([A-Za-z]{3})$/)
  if (!match) return null
  const month = ({ JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 } as Record<string, number>)[match[2].toUpperCase()]
  if (!month) return null
  let resolvedYear = year
  if (month - sheetMonth > 6) resolvedYear--
  else if (sheetMonth - month > 6) resolvedYear++
  return formatDate(resolvedYear, month, Number(match[1]))
}

function monthSheet(value: string): { year: number; month: number } | null {
  const match = value.trim().match(/^(0?\d|1[0-2])[./_-](20\d{2})$/)
  if (!match) return null
  const month = Number(match[1]), year = Number(match[2])
  return month >= 1 && month <= 12 ? { month, year } : null
}

function monthName(value: string): number | null {
  const match = value.trim().toUpperCase().match(/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/)
  if (!match) return null
  return ({ JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 } as Record<string, number>)[match[1]]
}

function fileYear(fileName: string): number | null {
  const match = fileName.match(/(?:^|[^\d])(20\d{2})(?:[^\d]|$)/)
  return match ? Number(match[1]) : null
}

function sheetRows(sheet: XLSX.WorkSheet) {
  const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1')
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true }) as unknown[][]
  const at = (row: number, col: number) => rows[row - range.s.r]?.[col - range.s.c] ?? null
  return { range, rows, at }
}

function mergedValue(sheet: XLSX.WorkSheet, row: number, column: number): unknown {
  if (row < 0 || column < 0) return null
  for (const merge of (sheet['!merges'] as XLSX.Range[] | undefined) ?? []) {
    if (merge.s.r <= row && row <= merge.e.r && merge.s.c <= column && column <= merge.e.c) return sheet[XLSX.utils.encode_cell(merge.s)]?.v ?? null
  }
  return sheet[XLSX.utils.encode_cell({ r: row, c: column })]?.v ?? null
}

function resultRow(profile: StagePlanProfile, sheet: string, sourceRow: number, coordinate: string, values: Omit<ImportedStagePlanRow, 'sourceKey' | 'sourceSheet' | 'sourceRow'>): ImportedStagePlanRow {
  return { sourceKey: hash([profile, sheet, coordinate]), sourceSheet: sheet, sourceRow, ...values }
}

function sourceColumns(sheet: XLSX.WorkSheet, row: number, headerRow: number, range: XLSX.Range) {
  return Array.from({ length: range.e.c - range.s.c + 1 }, (_, index) => {
    const column = range.s.c + index
    const header = headerRow >= 0 ? text(mergedValue(sheet, headerRow, column)) : ''
    return {
      column: XLSX.utils.encode_col(column),
      header: header || `Cột ${XLSX.utils.encode_col(column)}`,
      value: jsonValue(mergedValue(sheet, row, column)),
    }
  })
}

function formulaCellCount(workbook: XLSX.WorkBook): number {
  let count = 0
  for (const sheet of Object.values(workbook.Sheets)) {
    for (const [address, cell] of Object.entries(sheet)) {
      if (!address.startsWith('!') && cell && typeof cell === 'object' && 'f' in cell && cell.f) count++
    }
  }
  return count
}

const WARPING_WORK_ORDER_REF = /^[A-Z][A-Z0-9]*(?:\s+\d{1,6})?\s*[-/]\s*\d{1,6}(?:\s*[-/]\s*\d{1,6})*$/i
function warpingWorkOrderRef(row: unknown[]): string | null {
  return row.slice(0, 3).map(text).find(value => WARPING_WORK_ORDER_REF.test(value)) ?? null
}

function parseExtruderMachine(workbook: XLSX.WorkBook, fileName: string, selectedSheet?: string): StagePlanParseResult {
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  const availableSheets = workbook.SheetNames.filter(name => monthSheet(name) !== null)
  if (!selectedSheet) return { stage: 'extruder', profile: 'extruder-machine', scopeKey: '', fileName, sourceSheets: [], availableSheets, rows: [], warnings: [], needsSheetSelection: true }
  const period = monthSheet(selectedSheet), sheet = workbook.Sheets[selectedSheet]
  if (!period || !sheet) throw new Error('Chọn đúng sheet tháng trong file EXTRUDER.')
  const { range, rows, at } = sheetRows(sheet)
  let dateHeaderRow = -1
  let dateColumns: Array<{ column: number; date: string }> = []
  for (let row = range.s.r; row <= Math.min(range.e.r, range.s.r + 14); row++) {
    const found: Array<{ column: number; date: string }> = []
    for (let column = range.s.c + 13; column <= range.e.c; column++) {
      const date = parseDayMonthName(at(row, column), period.year, period.month, date1904)
      if (date) found.push({ column, date })
    }
    if (found.length > dateColumns.length) { dateHeaderRow = row; dateColumns = found }
  }
  if (dateHeaderRow < 0 || !dateColumns.length) throw new Error(`Không tìm thấy cột ngày trong sheet ${selectedSheet}.`)

  const rowsOut: ImportedStagePlanRow[] = []
  let machineLabel: string | null = null
  for (let row = dateHeaderRow + 1; row <= range.e.r; row++) {
    const sourceCells = rows[row - range.s.r] ?? []
    const machine = sourceCells.map(text).find(value => /^NO\s*\d+$/i.test(value))
    if (machine) machineLabel = machine.toUpperCase().replace(/\s+/g, ' ')
    const orderRef = text(at(row, 3))
    if (!machineLabel || !orderRef) continue
    const product = {
      orderRef, color: jsonValue(at(row, 4)), mb: jsonValue(at(row, 5)), gauge: jsonValue(at(row, 6)), denier: jsonValue(at(row, 7)),
      uv: jsonValue(at(row, 8)), frPe01: jsonValue(at(row, 9)), irEmal104: jsonValue(at(row, 10)), resinMf: jsonValue(at(row, 11)),
      resinUv4: jsonValue(at(row, 12)), recycled: jsonValue(at(row, 13)),
    }
    for (const { column, date } of dateColumns) {
      const sourceValue = at(row, column)
      if (sourceValue == null || String(sourceValue).trim() === '') continue
      const sourceCell = XLSX.utils.encode_cell({ r: row, c: column })
      rowsOut.push(resultRow('extruder-machine', selectedSheet, row + 1, sourceCell, {
        planDate: date, machineLabel, orderRef,
        displayData: { ...product, sourceValue: jsonValue(sourceValue), sourceCell }, warnings: [],
      }))
    }
  }
  return { stage: 'extruder', profile: 'extruder-machine', scopeKey: `${period.year}-${String(period.month).padStart(2, '0')}`, fileName, sourceSheets: [selectedSheet], availableSheets, rows: rowsOut, warnings: [] }
}

function parseFiberMatrix(workbook: XLSX.WorkBook, fileName: string, selectedSheet?: string, selectedYear?: number): StagePlanParseResult {
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  const availableSheets = workbook.SheetNames.filter(name => monthName(name) !== null)
  if (!selectedSheet) return { stage: 'extruder', profile: 'fiber-demand-matrix', scopeKey: '', fileName, sourceSheets: [], availableSheets, rows: [], warnings: [], needsSheetSelection: true }
  const month = monthName(selectedSheet), year = selectedYear ?? fileYear(fileName), sheet = workbook.Sheets[selectedSheet]
  if (!month || !year || !sheet) throw new Error('Chọn đúng sheet tháng và năm trong file Chỉ kéo sợi.')
  const { range, rows, at } = sheetRows(sheet)
  const rowsOut: ImportedStagePlanRow[] = []
  for (let row = range.s.r + 2; row <= range.e.r; row++) {
    const date = serialDate(at(row, range.s.c), date1904)
    if (!date) continue
    const products: Array<{ column: string; yarnGroup: string; specification: string; value: unknown }> = []
    let activeGroup = ''
    for (let column = range.s.c + 1; column <= range.e.c; column++) {
      const group = text(mergedValue(sheet, range.s.r, column))
      if (group) activeGroup = group
      const specification = text(at(range.s.r + 1, column))
      const value = at(row, column)
      if (normalized(activeGroup) === 'TOTAL') continue
      if (value == null || String(value).trim() === '') continue
      products.push({ column: XLSX.utils.encode_col(column), yarnGroup: activeGroup, specification, value: jsonValue(value) })
    }
    if (!products.length) continue
    const expectedMonth = `${year}-${String(month).padStart(2, '0')}`
    rowsOut.push(resultRow('fiber-demand-matrix', selectedSheet, row + 1, `${date}:row-${row + 1}`, {
      planDate: date, machineLabel: null, orderRef: null,
      displayData: { date, products, valueUnit: null },
      warnings: date.slice(0, 7) !== expectedMonth ? ['Ngày ngoài tháng của sheet; giữ nguyên ngày nguồn.'] : [],
    }))
  }
  return { stage: 'extruder', profile: 'fiber-demand-matrix', scopeKey: `${year}-${String(month).padStart(2, '0')}`, fileName, sourceSheets: [selectedSheet], availableSheets, rows: rowsOut, warnings: [] }
}

function parseWarpingOrders(workbook: XLSX.WorkBook, fileName: string): StagePlanParseResult {
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  const rowsOut: ImportedStagePlanRow[] = [], sourceSheets: string[] = []
  for (const sourceSheet of workbook.SheetNames) {
    const sheet = workbook.Sheets[sourceSheet]
    if (!sheet?.['!ref']) continue
    const { range, rows, at } = sheetRows(sheet)
    const titleIndex = rows.findIndex(row => row.some(value => /WARPING\s+WORK\s+ORDER/i.test(text(value))))
    if (titleIndex < 0) continue
    const headerIndex = rows.findIndex((row, index) => index > titleIndex && row.some(value => normalized(value).includes('DENIOR')) && row.some(value => normalized(value).includes('STRAND')) && row.some(value => normalized(value).includes('WEAVING NO')))
    if (headerIndex < 0) continue
    const headerRow = range.s.r + headerIndex
    const headers = rows[headerIndex] ?? []
    const col = (needle: string) => headers.findIndex(value => normalized(value).includes(needle)) + range.s.c
    const cols = { denier: col('DENIOR'), strand: col('STRAND'), color: col('COLOUR'), weaving: col('WEAVING NO'), amount: col('AMOUNT'), beam: col('BIM'), weight: col('WEIGHT (KG)'), counting: col('COUNTING'), remark: col('REMARK'), netWeight: col('SỐ KG CÂN'), beamWeight: col('SỐ KG BEAM'), winding: col('SỐ MÁY CUỐN') }
    sourceSheets.push(sourceSheet)
    let orderRef = text(at(range.s.r, range.s.c + 2)) || sourceSheet
    const product = text(at(range.s.r + 1, range.s.c + 2))
    for (let row = range.s.r; row <= headerRow; row++) {
      const blockOrderRef = warpingWorkOrderRef(rows[row - range.s.r] ?? [])
      if (blockOrderRef) orderRef = blockOrderRef
    }
    for (let row = headerRow + 1; row <= range.e.r; row++) {
      // [MoM 27/11/2026 §Issue 10] One CC AQ sheet can contain multiple work-order blocks.
      const blockOrderRef = warpingWorkOrderRef(rows[row - range.s.r] ?? [])
      if (blockOrderRef) orderRef = blockOrderRef
      const denier = at(row, cols.denier), strand = at(row, cols.strand), color = at(row, cols.color)
      if (denier == null || text(denier) === '' || strand == null || text(strand) === '' || !Number.isFinite(Number(denier)) || !Number.isFinite(Number(strand)) || !text(color)) continue
      const fields = {
        rowNo: jsonValue(at(row, range.s.c)), denier: jsonValue(denier), strand: jsonValue(strand), color: jsonValue(color),
        weavingMachineRef: jsonValue(at(row, cols.weaving)), amount: jsonValue(at(row, cols.amount)), beamCount: jsonValue(at(row, cols.beam)),
        weightKgs: jsonValue(at(row, cols.weight)), counting: jsonValue(at(row, cols.counting)), remark: jsonValue(at(row, cols.remark)),
        netWeightKgs: jsonValue(at(row, cols.netWeight)), beamWeightKgs: jsonValue(at(row, cols.beamWeight)), windingMachine: jsonValue(at(row, cols.winding)),
      }
      rowsOut.push(resultRow('warping-work-order', sourceSheet, row + 1, `${sourceSheet}:${row + 1}`, {
        planDate: null, machineLabel: null, orderRef,
        displayData: { orderRef, product, sourceDateNote: serialDate(at(range.s.r + 7, range.s.c + 11), date1904) ?? jsonValue(at(range.s.r + 7, range.s.c + 11)), fields },
        warnings: ['Chưa có ngày/ca mắc sợi được xác nhận; giữ trong danh sách chưa xếp lịch.'],
      }))
    }
  }
  if (!sourceSheets.length) throw new Error('Không tìm thấy sheet WARPING WORK ORDER trong workbook.')
  const skippedSheets = workbook.SheetNames.filter(name => !sourceSheets.includes(name))
  return { stage: 'warping', profile: 'warping-work-order', scopeKey: 'all', fileName, sourceSheets, availableSheets: sourceSheets, skippedSheets, rows: rowsOut, warnings: ['Các phiếu chưa có ngày sản xuất sẽ không được đặt vào lưới lịch.', ...(skippedSheets.length ? [`Bỏ qua ${skippedSheets.length} sheet không có WARPING WORK ORDER.`] : [])] }
}

function sheetDate(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})(?:\s*\(\d+\))?$/)
  return match ? formatDate(Number(match[3]), Number(match[2]), Number(match[1])) : null
}

function internalPalletDate(sheet: XLSX.WorkSheet, range: XLSX.Range, date1904 = false): string | null {
  for (let row = range.s.r; row <= Math.min(range.e.r, range.s.r + 5); row++) for (let column = range.s.c; column <= Math.min(range.e.c, range.s.c + 12); column++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })]
    const format = typeof cell?.z === 'string' && /[dmy]/i.test(cell.z)
    const date = format ? serialDate(cell?.v, date1904) : typeof cell?.w === 'string' ? serialDate(cell.w, date1904) : typeof cell?.v === 'string' ? serialDate(cell.v, date1904) : null
    if (date) return date
  }
  return null
}

function parsePalletPlans(workbook: XLSX.WorkBook, fileName: string, selectedPeriod?: string): StagePlanParseResult {
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  const rowsOut: ImportedStagePlanRow[] = [], sourceSheets: string[] = [], warnings: string[] = []
  const availableSheets: string[] = []
  for (const sourceSheet of workbook.SheetNames) {
    const sheet = workbook.Sheets[sourceSheet]
    if (!sheet?.['!ref']) continue
    const { range, rows, at } = sheetRows(sheet)
    const headerIndex = rows.findIndex(row => row.some(value => normalized(value).includes('ĐƠN HÀNG')) && row.some(value => normalized(value).includes('MÀU')) && row.some(value => normalized(value).includes('KHỔ RỘNG')))
    const alternateHeaderIndex = rows.findIndex(row => row.some(value => normalized(value).includes('QTY PALLET')) && row.some(value => normalized(value).includes('QTY ROLL/PALLET')))
    const hasPlanTitle = rows.some(row => row.some(value => normalized(value).includes('KẾ HOẠCH ĐÓNG PALLET')))
    const isRecognized = headerIndex >= 0 || alternateHeaderIndex >= 0 || hasPlanTitle
    if (!isRecognized) continue
    availableSheets.push(sourceSheet)
  }
  if (!availableSheets.length) throw new Error('Không tìm thấy bảng kế hoạch pallet trong workbook.')
  if (!selectedPeriod) return { stage: 'packing', profile: 'pallet-dated', scopeKey: '', fileName, sourceSheets: [], availableSheets, rows: [], warnings: [], needsSheetSelection: true }

  const allSheets = selectedPeriod === 'all'
  for (const sourceSheet of availableSheets) {
    const sheet = workbook.Sheets[sourceSheet]
    if (!sheet?.['!ref']) continue
    const { range, rows, at } = sheetRows(sheet)
    const headerIndex = rows.findIndex(row => row.some(value => normalized(value).includes('ĐƠN HÀNG')) && row.some(value => normalized(value).includes('MÀU')) && row.some(value => normalized(value).includes('KHỔ RỘNG')))
    const alternateHeaderIndex = rows.findIndex(row => row.some(value => normalized(value).includes('QTY PALLET')) && row.some(value => normalized(value).includes('QTY ROLL/PALLET')))
    const hasPlanTitle = rows.some(row => row.some(value => normalized(value).includes('KẾ HOẠCH ĐÓNG PALLET')))
    if (headerIndex < 0 && alternateHeaderIndex < 0 && !hasPlanTitle) continue
    const tabDate = sheetDate(sourceSheet), internalDate = internalPalletDate(sheet, range, date1904)
    const sourcePeriod = (tabDate ?? internalDate)?.slice(0, 7) ?? 'undated'
    if (!allSheets && sourcePeriod !== selectedPeriod) continue
    const headerIndexFound = headerIndex >= 0 || alternateHeaderIndex >= 0
    const headerRow = range.s.r + (headerIndex >= 0 ? headerIndex : alternateHeaderIndex)
    const headers = headerIndex >= 0 ? rows[headerIndex] ?? [] : []
    const col = (needle: string, fallback: number) => {
      const index = headers.findIndex(value => normalized(value).includes(needle))
      return range.s.c + (index >= 0 ? index : fallback)
    }
    const cols = {
      order: col('ĐƠN HÀNG', 0), color: col('MÀU', 1), width: col('KHỔ RỘNG', 2),
      length: col('CHIỀU DÀI', 3), weight: col('TRỌNG LƯỢNG', 4),
      quantity: col('SỐ LƯỢNG ĐƠN', 5), pallets: col('SỐ LƯỢNG PALLET', 6),
      rollsPerPallet: col('SỐ CUỘN/PALLET', 7), palletSize: col('KÍCH THƯỚC PALLET', 8),
      orderNo: col('SỐ ĐƠN HÀNG', 9),
    }
    const conflict = Boolean(tabDate && internalDate && tabDate !== internalDate)
    const planDate = conflict ? null : internalDate ?? tabDate
    sourceSheets.push(sourceSheet)
    if (conflict) warnings.push(`${sourceSheet}: ngày tab ${tabDate} khác ngày trong sheet ${internalDate}; không xếp tự động.`)
    let activeOrderRef: string | null = null
    for (let row = headerIndexFound ? headerRow + 1 : range.s.r; row <= range.e.r; row++) {
      const order = text(mergedValue(sheet, row, cols.order))
      const color = mergedValue(sheet, row, cols.color), width = mergedValue(sheet, row, cols.width), length = mergedValue(sheet, row, cols.length), weight = mergedValue(sheet, row, cols.weight)
      const summaryMarker = [order, color, width, length, weight].some(value => /^(?:TOTAL|SUBTOTAL|TỔNG|CỘNG)(?:\b|[\s:.-]|$)/i.test(normalized(value)))
      const coreValues = [color, width, length, weight]
      const populatedCoreValues = coreValues.filter(value => value != null && String(value).trim() !== '')
      const hasNumericProductValue = [width, length, weight].some(value => typeof value === 'number' && Number.isFinite(value))
      if (summaryMarker || populatedCoreValues.length < 2 || !hasNumericProductValue) {
        activeOrderRef = null
        continue
      }
      if (order) activeOrderRef = order
      const orderRef = headerIndex >= 0 ? order || null : activeOrderRef
      const payload = {
        orderRef, color: jsonValue(color), width: jsonValue(width), length: jsonValue(length), weight: jsonValue(weight),
        quantity: jsonValue(mergedValue(sheet, row, cols.quantity)), pallets: jsonValue(mergedValue(sheet, row, cols.pallets)),
        rollsPerPallet: jsonValue(mergedValue(sheet, row, cols.rollsPerPallet)), palletSize: jsonValue(mergedValue(sheet, row, cols.palletSize)),
        orderNo: jsonValue(mergedValue(sheet, row, cols.orderNo)), sheetDate: tabDate, internalDate,
        sourceColumns: sourceColumns(sheet, row, headerIndexFound ? headerRow : -1, range),
      }
      rowsOut.push(resultRow('pallet-dated', sourceSheet, row + 1, `${sourceSheet}:${row + 1}`, {
        planDate, machineLabel: null, orderRef, displayData: payload,
        warnings: conflict ? [`Ngày tab ${tabDate} và ngày trong sheet ${internalDate} không khớp.`] : planDate ? [] : ['Không tìm thấy ngày kế hoạch; để ở danh sách chưa xếp lịch.'],
      }))
    }
  }
  if (!sourceSheets.length) throw new Error(`Không tìm thấy sheet kế hoạch pallet cho kỳ ${selectedPeriod}.`)
  const skippedSheets = workbook.SheetNames.filter(name => !availableSheets.includes(name))
  if (skippedSheets.length) warnings.push(`Không nhận diện được ${skippedSheets.length} sheet: ${skippedSheets.join(', ')}.`)
  if (allSheets) {
    const latestDate = rowsOut.map(row => row.planDate).filter((value): value is string => Boolean(value)).sort().pop()
    return { stage: 'packing', profile: 'pallet-dated', scopeKey: 'all', displayScopeKey: latestDate?.slice(0, 7), fileName, sourceSheets, availableSheets, skippedSheets, rows: rowsOut, warnings }
  }
  const selectedSheets = sourceSheets.filter(name => (sheetDate(name) ?? internalPalletDate(workbook.Sheets[name], sheetRows(workbook.Sheets[name]).range, date1904))?.slice(0, 7) === selectedPeriod)
  const outOfPeriod = availableSheets.filter(name => !selectedSheets.includes(name))
  if (outOfPeriod.length) warnings.push(`Bỏ qua ${outOfPeriod.length} sheet ngoài kỳ ${selectedPeriod}.`)
  return { stage: 'packing', profile: 'pallet-dated', scopeKey: selectedPeriod, displayScopeKey: selectedPeriod, fileName, sourceSheets: selectedSheets, availableSheets, skippedSheets: [...skippedSheets, ...outOfPeriod], rows: rowsOut, warnings }
}

function parsePackingGuide(workbook: XLSX.WorkBook, fileName: string): StagePlanParseResult {
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  const rowsOut: ImportedStagePlanRow[] = [], sourceSheets: string[] = [], availableSheets: string[] = [], warnings: string[] = []
  for (const sourceSheet of workbook.SheetNames) {
    const sheet = workbook.Sheets[sourceSheet]
    if (!sheet?.['!ref']) continue
    const { range, rows, at } = sheetRows(sheet)
    const headerIndex = rows.findIndex(row =>
      row.some(value => normalized(value).includes('ĐƠN HÀNG'))
      && row.some(value => normalized(value).includes('MÀU'))
      && row.some(value => normalized(value).includes('RỘNG'))
      && row.some(value => normalized(value).includes('DÀI'))
      && row.some(value => normalized(value).includes('TRỌNG') || normalized(value).includes('WEIGHT')),
    )
    if (headerIndex < 0) continue
    availableSheets.push(sourceSheet)
    const headerRow = range.s.r + headerIndex, headers = rows[headerIndex] ?? []
    const col = (needle: string, fallback: number) => {
      const index = headers.findIndex(value => normalized(value).includes(needle))
      return range.s.c + (index >= 0 ? index : fallback)
    }
    const weightIndex = headers.findIndex(value => normalized(value).includes('TRỌNG') || normalized(value).includes('WEIGHT'))
    const cols = { order: col('ĐƠN HÀNG', 0), color: col('MÀU', 1), width: col('RỘNG', 2), length: col('DÀI', 3), weight: range.s.c + (weightIndex >= 0 ? weightIndex : 4) }
    let sourceDate: string | null = null
    let sourceDateCell: string | null = null
    let sourceDateRaw: unknown = null
    for (let row = range.s.r; row < headerRow; row++) {
      for (let column = range.s.c; column < range.e.c; column++) {
        if (normalized(at(row, column)) !== 'DATE') continue
        const value = at(row, column + 1)
        sourceDate = serialDate(value, date1904)
        sourceDateCell = XLSX.utils.encode_cell({ r: row, c: column + 1 })
        sourceDateRaw = jsonValue(value)
        break
      }
      if (sourceDateCell) break
    }
    sourceSheets.push(sourceSheet)
    for (let row = headerRow + 1; row <= range.e.r; row++) {
      const color = mergedValue(sheet, row, cols.color), width = mergedValue(sheet, row, cols.width), length = mergedValue(sheet, row, cols.length), weight = mergedValue(sheet, row, cols.weight)
      const populated = [color, width, length, weight].filter(value => value != null && String(value).trim() !== '')
      const hasNumericProductValue = [width, length, weight].some(value => typeof value === 'number' && Number.isFinite(value))
      if (populated.length < 2 || !hasNumericProductValue) continue
      const orderRef = text(mergedValue(sheet, row, cols.order)) || null
      const payload = {
        orderRef, color: jsonValue(color), width: jsonValue(width), length: jsonValue(length), weight: jsonValue(weight),
        cw: jsonValue(at(row, range.s.c + 5)),
        specifiedMeters: [6, 7, 8].map(index => jsonValue(at(row, range.s.c + index))),
        specifiedKilograms: [9, 10, 11].map(index => jsonValue(at(row, range.s.c + index))),
        foldType: jsonValue(at(row, range.s.c + 12)), strapCount: jsonValue(at(row, range.s.c + 15)),
        rollsPerBundle: jsonValue(at(row, range.s.c + 16)), strapColor: jsonValue(at(row, range.s.c + 17)),
        labelPosition: jsonValue(at(row, range.s.c + 18)), eyeletLines: jsonValue(at(row, range.s.c + 19)),
        totalRolls: jsonValue(at(row, range.s.c + 20)), coreTube: [21, 22, 23, 24].map(index => jsonValue(at(row, range.s.c + index))),
        coreTubeKg: jsonValue(at(row, range.s.c + 25)), loss: [26, 27].map(index => jsonValue(at(row, range.s.c + index))),
        wrapSize: [28, 29, 30].map(index => jsonValue(at(row, range.s.c + index))),
        wrapKg: jsonValue(at(row, range.s.c + 31)), sourceDate, sourceDateCell, sourceDateRaw,
        sourceColumns: sourceColumns(sheet, row, headerRow, range),
      }
      rowsOut.push(resultRow('packing-guide', sourceSheet, row + 1, `${sourceSheet}:${row + 1}`, {
        planDate: null, machineLabel: null, orderRef, displayData: payload, warnings: [],
      }))
    }
  }
  if (!sourceSheets.length) throw new Error('Không tìm thấy bảng Hướng dẫn đóng gói có các cột Đơn hàng, Màu, Rộng, Dài và Trọng lượng.')
  const skippedSheets = workbook.SheetNames.filter(name => !availableSheets.includes(name))
  if (skippedSheets.length) warnings.push(`Không nhận diện được ${skippedSheets.length} sheet: ${skippedSheets.join(', ')}.`)
  if (sourceSheets.length > 1) warnings.push(`Đã đọc ${sourceSheets.length} sheet có bảng hướng dẫn; ngày DATE chỉ được giữ làm metadata nguồn.`)
  else warnings.push('Ngày DATE của workbook được giữ làm metadata nguồn; dòng hướng dẫn chưa có ngày kế hoạch riêng.')
  return { stage: 'packing', profile: 'packing-guide', scopeKey: 'all', fileName, sourceSheets, availableSheets, skippedSheets, rows: rowsOut, warnings }
}

export function parseStagePlanWorkbook(buffer: Buffer, fileName: string, profile: StagePlanProfile, selectedSheet?: string, selectedYear?: number, selectedPeriod?: string): StagePlanParseResult {
  const source = readWorkbook(buffer)
  let result: StagePlanParseResult
  if (profile === 'extruder-machine') result = parseExtruderMachine(source, fileName, selectedSheet)
  else if (profile === 'fiber-demand-matrix') result = parseFiberMatrix(source, fileName, selectedSheet, selectedYear)
  else if (profile === 'warping-work-order') result = parseWarpingOrders(source, fileName)
  else if (profile === 'packing-guide') result = parsePackingGuide(source, fileName)
  else result = parsePalletPlans(source, fileName, selectedPeriod)
  const formulas = formulaCellCount(source)
  if (formulas) result.warnings.push(`Workbook có ${formulas.toLocaleString('vi-VN')} ô công thức; chỉ đọc giá trị cache có sẵn, không chạy/tính lại công thức.`)
  return result
}
