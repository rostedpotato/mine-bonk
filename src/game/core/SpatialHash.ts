interface CellBucket {
  ids: number[];
  xs: number[];
  zs: number[];
  count: number;
}

const KEY_OFFSET = 1_048_576; // 2^20
const KEY_STRIDE = 2_097_152; // 2^21

/**
 * 2D XZ uniform spatial hash grid with reusable buckets to minimize GC pressure.
 * Stores entity coordinates per cell so radius queries perform exact Euclidean checks
 * and never emit duplicates or stale entries after `clear()`.
 */
export class SpatialHash {
  readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly buckets = new Map<number, CellBucket>();
  private readonly activeBuckets: CellBucket[] = [];
  private readonly seenIds = new Set<number>();

  constructor(cellSize = 6) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialHash cellSize must be > 0, received ${cellSize}`);
    }
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  private hashCell(cx: number, cz: number): number {
    return (cx + KEY_OFFSET) * KEY_STRIDE + (cz + KEY_OFFSET);
  }

  /** Clears all entries while retaining allocated bucket buffers for reuse. */
  clear(): void {
    for (let i = 0; i < this.activeBuckets.length; i++) {
      this.activeBuckets[i].count = 0;
    }
    this.activeBuckets.length = 0;
  }

  /** Inserts an entity ID at world XZ coordinates. */
  insert(id: number, x: number, z: number): void {
    const cx = Math.floor(x * this.invCellSize);
    const cz = Math.floor(z * this.invCellSize);
    const key = this.hashCell(cx, cz);

    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { ids: [], xs: [], zs: [], count: 0 };
      this.buckets.set(key, bucket);
    }

    if (bucket.count === 0) {
      this.activeBuckets.push(bucket);
    }

    const idx = bucket.count;
    bucket.ids[idx] = id;
    bucket.xs[idx] = x;
    bucket.zs[idx] = z;
    bucket.count = idx + 1;
  }

  /**
   * Queries all entity IDs within exact radius `r` (inclusive) of `(x, z)` on the XZ plane.
   * Writes deduplicated results into `out` (clearing `out` first) and returns `out`.
   */
  queryRadius(x: number, z: number, r: number, out: number[]): number[] {
    out.length = 0;
    if (!Number.isFinite(r) || r < 0) return out;

    const minCx = Math.floor((x - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const minCz = Math.floor((z - r) * this.invCellSize);
    const maxCz = Math.floor((z + r) * this.invCellSize);
    const rSq = r * r;

    this.seenIds.clear();

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.buckets.get(this.hashCell(cx, cz));
        if (!bucket || bucket.count === 0) continue;

        for (let i = 0; i < bucket.count; i++) {
          const dx = bucket.xs[i] - x;
          const dz = bucket.zs[i] - z;
          if (dx * dx + dz * dz <= rSq) {
            const id = bucket.ids[i];
            if (!this.seenIds.has(id)) {
              this.seenIds.add(id);
              out.push(id);
            }
          }
        }
      }
    }

    return out;
  }
}
