export type OrderRollLine = {
  id: string
  piNumber: string
  color: string | null
  widthM: number | null
  gsm: number | null
}

export type ProducedRollGroup = {
  orderId: string | null
  orderRef: string | null
  color: string | null
  width: number | null
  weightSpec: number | null
  quantity: number
}

const norm = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
const sameNumber = (left: number | null, right: number | null) => left != null && right != null && Math.abs(left - right) < 0.001

function uniqueLine(lines: OrderRollLine[], group: ProducedRollGroup): OrderRollLine | null {
  if (group.orderId) return lines.find(line => line.id === group.orderId) ?? null
  const pi = norm(group.orderRef)
  if (!pi) return null
  const samePi = lines.filter(line => norm(line.piNumber) === pi)
  if (samePi.length === 1) return samePi[0]
  const sameColor = samePi.filter(line => norm(line.color) === norm(group.color) && norm(line.color) !== '')
  if (sameColor.length === 1) return sameColor[0]
  const sameSpec = sameColor.filter(line => sameNumber(line.widthM, group.width) && sameNumber(line.gsm, group.weightSpec))
  return sameSpec.length === 1 ? sameSpec[0] : null
}

export function assignProducedRolls(lines: readonly OrderRollLine[], groups: readonly ProducedRollGroup[]): Map<string, number | null> {
  const totals = new Map<string, number | null>(lines.map(line => [line.id, null]))
  for (const group of groups) {
    if (!Number.isFinite(group.quantity)) continue
    const line = uniqueLine(lines as OrderRollLine[], group)
    if (!line) continue
    totals.set(line.id, (totals.get(line.id) ?? 0) + group.quantity)
  }
  return totals
}
