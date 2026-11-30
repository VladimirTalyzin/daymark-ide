import { describe, expect, it } from 'vitest';
import { layoutDiagnosticMarkers } from './error-overview';

describe('diagnostic overview markers', () => {
  it('keeps an error and a warning that share a vertical position', () => {
    const warning = { position: 4, severity: 'warning', message: 'Warning' } as const;
    const error = { position: 7, severity: 'error', message: 'Error' } as const;

    expect(layoutDiagnosticMarkers([warning, error], () => 20)).toEqual([
      { diagnostic: warning, top: 20 },
      { diagnostic: error, top: 20 },
    ]);
  });

  it('only skips overlapping markers of the same severity', () => {
    const first = { position: 20, severity: 'error', message: 'First error' } as const;
    const overlapping = { position: 23, severity: 'error', message: 'Overlapping error' } as const;
    const warning = { position: 24, severity: 'warning', message: 'Warning' } as const;
    const next = { position: 28, severity: 'error', message: 'Next error' } as const;

    expect(layoutDiagnosticMarkers([first, overlapping, warning, next], (position) => position)).toEqual([
      { diagnostic: first, top: 20 },
      { diagnostic: warning, top: 24 },
      { diagnostic: next, top: 28 },
    ]);
  });
});
