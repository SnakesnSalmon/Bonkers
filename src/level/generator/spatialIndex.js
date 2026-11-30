/**
 * Spatial index for the generator: platforms and keep-out zones, bucketed by
 * height, queried with WRAPPED horizontal distance. Items keep their absolute
 * (unwrapped) coordinates; a query returns each overlapping item together
 * with the horizontal shift (a multiple of the stage width) that brings it
 * next to the query area.
 */

export class SpatialIndex {
  constructor(width, cell = 12) {
    this.width = width;
    this.cell = cell;
    this.buckets = new Map();
    this.items = new Set();
  }

  cellRange(minY, maxY) {
    return [Math.floor(minY / this.cell), Math.floor(maxY / this.cell)];
  }

  /** @param {{bounds:{minX:number,minY:number,maxX:number,maxY:number}}} item */
  add(item) {
    this.items.add(item);
    const [a, b] = this.cellRange(item.bounds.minY, item.bounds.maxY);
    for (let c = a; c <= b; c++) {
      let list = this.buckets.get(c);
      if (!list) this.buckets.set(c, (list = []));
      list.push(item);
    }
    return item;
  }

  remove(item) {
    if (!this.items.delete(item)) return;
    const [a, b] = this.cellRange(item.bounds.minY, item.bounds.maxY);
    for (let c = a; c <= b; c++) {
      const list = this.buckets.get(c);
      if (!list) continue;
      const i = list.indexOf(item);
      if (i >= 0) list.splice(i, 1);
    }
  }

  /**
   * Items whose bounds overlap `q` (with wrap). Returns [{item, dx}], where
   * item coordinates + dx are next to the query.
   */
  query(q, filter = null) {
    const W = this.width;
    const out = [];
    const seen = new Set();
    const [a, b] = this.cellRange(q.minY, q.maxY);
    for (let c = a; c <= b; c++) {
      const list = this.buckets.get(c);
      if (!list) continue;
      for (const item of list) {
        if (seen.has(item)) continue;
        seen.add(item);
        const ib = item.bounds;
        if (ib.maxY < q.minY || ib.minY > q.maxY) continue;
        if (filter && !filter(item)) continue;
        const kMin = Math.ceil((q.minX - ib.maxX) / W);
        const kMax = Math.floor((q.maxX - ib.minX) / W);
        for (let k = kMin; k <= kMax; k++) out.push({ item, dx: k * W });
      }
    }
    return out;
  }
}

export function expandBounds(b, m) {
  return { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
}
