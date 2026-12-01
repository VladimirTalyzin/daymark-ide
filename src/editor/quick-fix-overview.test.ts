import { describe, expect, it } from 'vitest';
import { layoutQuickFixMarkers } from './quick-fix-overview';

describe('quick-fix overview markers', () => {
  it('keeps every fixable diagnostic when multiple markers fall in the same slot', () => {
    const diagnostics = [{ top: 8 }, { top: 8 }, { top: 14 }, { top: 19 }, { top: 20 }, { top: 27 }, { top: 48 }];

    expect(layoutQuickFixMarkers(diagnostics, (diagnostic) => diagnostic.top)).toEqual([
      { top: 8, markers: diagnostics.slice(0, 4) },
      { top: 20, markers: diagnostics.slice(4, 6) },
      { top: 48, markers: diagnostics.slice(6) },
    ]);
  });
});
