import { describe, expect, it } from 'vitest';
import { firstUnnamed, updateFolder } from './cartelle';

const TREE = [
  { name: 'Contratti' },
  { name: 'Creatività', children: [{ name: 'Foto', children: [{ name: 'Grezze' }] }, { name: 'Video' }] },
];

describe('template delle cartelle', () => {
  it('rinomina, aggiunge e toglie a qualunque livello senza toccare le altre', () => {
    const renamed = updateFolder(TREE, [1, 0, 0], (n) => ({ ...n, name: 'Scelte' }));
    expect(renamed[1]?.children?.[0]?.children?.[0]?.name).toBe('Scelte');
    expect(renamed[0]).toBe(TREE[0]);
    expect(updateFolder(TREE, [1, 0], () => null)[1]?.children).toEqual([{ name: 'Video' }]);
    expect(TREE[1]?.children?.length).toBe(2);
  });

  it('trova la cartella senza nome anche dentro alle sottocartelle (prima si controllava solo il primo livello)', () => {
    expect(firstUnnamed(TREE)).toBeNull();
    expect(firstUnnamed([{ name: '  ' }, ...TREE])).toEqual([0]);
    expect(firstUnnamed(updateFolder(TREE, [1, 1], (n) => ({ ...n, name: '' })))).toEqual([1, 1]);
    expect(firstUnnamed(updateFolder(TREE, [1, 0, 0], (n) => ({ ...n, name: ' ' })))).toEqual([1, 0, 0]);
  });
});
