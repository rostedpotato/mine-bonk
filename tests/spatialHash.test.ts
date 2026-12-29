import { describe, expect, it } from 'vitest';
import { SpatialHash } from '../src/game/core/SpatialHash';

describe('SpatialHash', () => {
  it('queries entities across positive and negative cell boundaries', () => {
    const hash = new SpatialHash(6);
    const out: number[] = [];

    // Placed around cell boundary (0, 0) spanning cells (-1,-1), (0,-1), (-1,0), (0,0)
    hash.insert(1, -0.5, -0.5);
    hash.insert(2, 0.5, -0.5);
    hash.insert(3, -0.5, 0.5);
    hash.insert(4, 0.5, 0.5);
    hash.insert(5, 5.9, 5.9); // inside next cell corner, dist = ~8.34 from origin
    hash.insert(6, -6.1, 0.0); // across cell boundary, dist = 6.1

    hash.queryRadius(0, 0, 2.0, out);
    expect(out.sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);

    hash.queryRadius(0, 0, 6.2, out);
    expect(out.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 6]);
  });

  it('enforces exact inclusive radius boundary checks', () => {
    const hash = new SpatialHash(6);
    const out: number[] = [];

    // 3-4-5 right triangle -> distance is exactly 5.0
    hash.insert(10, 3, 4);
    hash.insert(11, 5, 0);
    hash.insert(12, 5.001, 0);
    hash.insert(13, 3, 4.001);

    hash.queryRadius(0, 0, 5.0, out);
    expect(out.sort((a, b) => a - b)).toEqual([10, 11]);
  });

  it('never returns duplicate IDs even if inserted multiple times across cells', () => {
    const hash = new SpatialHash(6);
    const out: number[] = [];

    hash.insert(42, 0.2, 0.2);
    hash.insert(42, -0.2, 0.2);
    hash.insert(42, 5.9, 0.1);
    hash.insert(7, 1.0, 0.0);

    hash.queryRadius(0, 0, 10, out);
    expect(out.sort((a, b) => a - b)).toEqual([7, 42]);
  });

  it('leaves zero stale entries after clear() and clears reused output arrays', () => {
    const hash = new SpatialHash(6);
    const out: number[] = [999, 1000];

    hash.insert(1, 1, 1);
    hash.insert(2, 2, 2);
    hash.insert(3, 18, -12);

    hash.queryRadius(1, 1, 3, out);
    expect(out.sort((a, b) => a - b)).toEqual([1, 2]);

    hash.clear();

    hash.queryRadius(1, 1, 50, out);
    expect(out).toEqual([]);

    // Re-insert into previously used buckets to verify buffer reuse works cleanly
    hash.insert(99, 1.5, 1.5);
    hash.queryRadius(1, 1, 2, out);
    expect(out).toEqual([99]);
  });

  it('handles zero/negative query radii and validates cellSize', () => {
    const hash = new SpatialHash(6);
    const out: number[] = [1, 2];

    hash.insert(5, 3, 3);
    hash.queryRadius(3, 3, 0, out);
    expect(out).toEqual([5]);

    hash.queryRadius(3, 3, -1, out);
    expect(out).toEqual([]);

    expect(() => new SpatialHash(0)).toThrow(RangeError);
    expect(() => new SpatialHash(-4)).toThrow(RangeError);
  });
});
