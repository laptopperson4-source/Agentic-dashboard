export const FOX = ['..O.......O', '.OOO.....OOO', '.OSOO...OOSO', '.OOOOOOOOOOO', 'OOOOOOOOOOOOO', 'OODOOOOOOODOO..WW', 'OODOOOOOOODOO..WW', 'WWWWOOOOOWWWW..OOO', '.WWWWWDWWWWW...OOO', '..WWWWWWWWW...OOO', '...OOWWWOO...OOO', '...OOWWWOOOOOOO', '...OOOOOOOOOOO', '...SS...SS'];
const COLORS: Record<string, string> = { O: '#ffb000', W: '#fff1cc', D: '#100b04', S: '#a86f00', X: 'currentColor' };

/** Draws rows of characters as square pixels. Only fixed, local art is passed in. */
export function sprite(rows: string[], width: number): string {
  const w = Math.max(...rows.map((r) => r.length));
  const rects = rows.map((row, y) => [...row].map((c, x) => COLORS[c] ? `<rect x="${x}" y="${y}" width="1.04" height="1.04" fill="${COLORS[c]}"/>` : '').join('')).join('');
  return `<svg viewBox="0 0 ${w} ${rows.length}" width="${width}" height="${width * rows.length / w}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

const GLYPHS: Record<string, string> = { A: '.X.|X.X|XXX|X.X|X.X', G: 'XXX|X..|X.X|X.X|XXX', E: 'XXX|X..|XX.|X..|XXX', N: 'XX.|X.X|X.X|X.X|X.X', T: 'XXX|.X.|.X.|.X.|.X.', I: 'XXX|.X.|.X.|.X.|XXX', C: 'XXX|X..|X..|X..|XXX' };
export function logo(word: string): string {
  const letters = [...word].map((c) => GLYPHS[c].split('|'));
  const rows = [0, 1, 2, 3, 4].map((y) => letters.map((l) => l[y]).join('.'));
  return `<h1 aria-label="${word}">${sprite(rows, 432)}</h1>`;
}
