import { buildSectorTree, type SectorNode } from '@hq/core/browser';

/** Le voci di un menu dei settori: ogni settore con i suoi sotto-settori, più «Da definire». */
export function SectorOptions({ sectors }: { sectors: SectorNode[] }) {
  return (
    <>
      <option value="">Da definire</option>
      {buildSectorTree(sectors).map((root) => (
        <optgroup key={root.id} label={root.name}>
          <option value={root.id}>{root.name} (in generale)</option>
          {root.children.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
