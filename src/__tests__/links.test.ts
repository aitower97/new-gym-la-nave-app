import { splitLinks } from '../utils/links';

describe('splitLinks', () => {
  it('texto sin enlaces queda igual', () => {
    expect(splitLinks('Hola, mañana no hay clase')).toEqual([{ text: 'Hola, mañana no hay clase' }]);
  });

  it('separa un enlace https y quita la puntuación final', () => {
    expect(splitLinks('Apúntate en https://forms.gle/abc123.')).toEqual([
      { text: 'Apúntate en ' },
      { text: 'https://forms.gle/abc123', url: 'https://forms.gle/abc123' },
      { text: '.' },
    ]);
  });

  it('www. sin protocolo abre con https', () => {
    expect(splitLinks('Ver www.lanave.es/tienda')).toEqual([
      { text: 'Ver ' },
      { text: 'www.lanave.es/tienda', url: 'https://www.lanave.es/tienda' },
    ]);
  });

  it('varios enlaces y saltos de línea', () => {
    const parts = splitLinks('Uno: http://a.com\nDos: https://b.com/x?y=1');
    expect(parts.filter((p) => p.url).map((p) => p.url)).toEqual(['http://a.com', 'https://b.com/x?y=1']);
    expect(parts.map((p) => p.text).join('')).toBe('Uno: http://a.com\nDos: https://b.com/x?y=1');
  });
});
