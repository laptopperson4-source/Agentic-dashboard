import React from 'react';

// Precision 14-segment chamfered digital LCD glyphs strictly for the AGENTIC wordmark.
// Segments: a(top), b(top-right), c(bottom-right), d(bottom), e(bottom-left), f(top-left),
// g1(mid-left), g2(mid-right), i(top-center), l(bottom-center)
type SegmentKey = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g1' | 'g2' | 'i' | 'l';

const SEGMENT_POLYGONS: Record<SegmentKey, string> = {
  a: '4.5,1 21.5,1 19,3.8 7,3.8',
  b: '22.4,2.2 22.4,15 19.6,12.6 19.6,4.8',
  c: '22.4,17 22.4,29.8 19.6,27.2 19.6,19.4',
  d: '4.5,31 21.5,31 19,28.2 7,28.2',
  e: '3.6,17 3.6,29.8 6.4,27.2 6.4,19.4',
  f: '3.6,2.2 3.6,15 6.4,12.6 6.4,4.8',
  g1: '4.8,16 7.4,14.5 12.4,14.5 12.4,17.5 7.4,17.5',
  g2: '21.2,16 18.6,14.5 13.6,14.5 13.6,17.5 18.6,17.5',
  i: '11.4,4.4 14.6,4.4 14.6,14.2 11.4,14.2',
  l: '11.4,17.8 14.6,17.8 14.6,27.6 11.4,27.6',
};

const GLYPH_MAP: Record<string, SegmentKey[]> = {
  A: ['a', 'b', 'c', 'e', 'f', 'g1', 'g2'],
  G: ['a', 'c', 'd', 'e', 'f', 'g2'],
  E: ['a', 'd', 'e', 'f', 'g1'],
  N: ['b', 'c', 'e', 'f', 'a'], // crisp geometric LCD N silhouette augmented with custom diagonal below
  T: ['a', 'i', 'l'],
  I: ['a', 'd', 'i', 'l'],
  C: ['a', 'd', 'e', 'f'],
};

const ALL_SEGMENTS = Object.keys(SEGMENT_POLYGONS) as SegmentKey[];

interface AgenticWordmarkProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const AgenticWordmark: React.FC<AgenticWordmarkProps> = ({ size = 'md', className = '' }) => {
  const letters = ['A', 'G', 'E', 'N', 'T', 'I', 'C'];
  const height = size === 'sm' ? 28 : size === 'lg' ? 44 : 30;
  const charWidth = 26;
  const gap = 5;
  const totalWidth = letters.length * charWidth + (letters.length - 1) * gap;

  return (
    <span className={`inline-flex items-center ${className}`} aria-label="Agentic">
      <svg
        viewBox={`0 0 ${totalWidth} 32`}
        height={height}
        width={(totalWidth / 32) * height}
        role="img"
        aria-label="AGENTIC"
        className="block shrink-0"
      >
        {letters.map((char, index) => {
          const offsetX = index * (charWidth + gap);
          const lit = new Set<SegmentKey>(GLYPH_MAP[char] ?? []);
          const isN = char === 'N';
          return (
            <g key={`${char}-${index}`} transform={`translate(${offsetX}, 0)`}>
              {ALL_SEGMENTS.map((seg) => (
                <polygon
                  key={seg}
                  points={SEGMENT_POLYGONS[seg]}
                  fill={!isN && lit.has(seg) ? '#ECECEC' : isN && ['b', 'c', 'e', 'f'].includes(seg) ? '#ECECEC' : '#262626'}
                  opacity={
                    !isN && lit.has(seg)
                      ? 1
                      : isN && ['b', 'c', 'e', 'f'].includes(seg)
                        ? 1
                        : 0.3
                  }
                />
              ))}
              {isN && (
                <polygon
                  points="6.1,3.2 9.2,3.2 19.9,28.8 16.8,28.8"
                  fill="#ECECEC"
                />
              )}
            </g>
          );
        })}
      </svg>
    </span>
  );
};

export const AgenticLoader: React.FC<{ label?: string }> = ({ label = 'Loading Agentic Systems' }) => (
  <div
    role="status"
    aria-live="polite"
    aria-label={label}
    className="min-h-screen gloss-canvas text-ink-primary flex items-center justify-center p-6"
  >
    <div className="overflow-hidden">
      <div className="agentic-wordmark-wipe">
        <AgenticWordmark size="lg" />
      </div>
    </div>
  </div>
);
