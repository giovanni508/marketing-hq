import * as THREE from 'three';

/**
 * Environment map della Caverna, generata qui (niente CDN, niente HDR da scaricare): una stanza buia con poche
 * strisce emissive (fari caldi sul soffitto, striscia acqua, rimbalzo corallo del neon di Kai) passata in PMREM.
 * Serve ai riflessi di metallo e pavimento lucido; la luce diffusa e' gia' cotta nella lightmap, quindi
 * l'intensita' e' bassa (0,25-0,4, vedi assets/3d/out/cave/report.json -> environment).
 */
export function createCaveEnvironment(gl: THREE.WebGLRenderer): THREE.Texture {
  const room = new THREE.Scene();
  room.add(
    new THREE.Mesh(
      new THREE.BoxGeometry(40, 18, 40),
      new THREE.MeshBasicMaterial({ color: '#0b1124', side: THREE.BackSide }),
    ),
  );
  const strip = (
    hex: string,
    power: number,
    size: [number, number, number],
    at: [number, number, number],
  ) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(...size),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(power) }),
    );
    m.position.set(...at);
    room.add(m);
  };
  // soffitto: file di faretti caldi
  for (const z of [-12, -4, 4, 12]) strip('#ffe0b5', 9, [14, 0.2, 1.2], [0, 8.6, z]);
  // parete di fondo: banda acqua (parete KPI e ologrammi)
  strip('#58d8ff', 5, [22, 3, 0.2], [0, 4, -19.5]);
  // lati: due barre fredde e un rimbalzo corallo
  strip('#6f8cff', 3, [0.2, 3, 16], [-19.5, 3, 0]);
  strip('#6f8cff', 3, [0.2, 3, 16], [19.5, 3, 0]);
  strip('#e63946', 2.2, [10, 1, 0.2], [0, 1.2, 19.5]);
  const pmrem = new THREE.PMREMGenerator(gl);
  const tex = pmrem.fromScene(room, 0.03).texture;
  pmrem.dispose();
  room.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  return tex;
}
