// 3D capsules, shared by the site and the film: a coloured cup, a pale lid and a dark seam, drawn as instances.
import * as THREE from 'three';

const shell = (from: number, to: number) => new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, from, to - from);
const plastic = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial({ roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.12, ...o });

export class Capsules {
  group = new THREE.Group();
  private cup: THREE.InstancedMesh; private lid: THREE.InstancedMesh; private seam: THREE.InstancedMesh;
  private m = new THREE.Matrix4(); private c = new THREE.Color();
  constructor(readonly count: number, lid = '#f4eeff') {
    const seam = new THREE.TorusGeometry(0.985, 0.075, 8, 36).rotateX(Math.PI / 2);
    this.cup = new THREE.InstancedMesh(shell(Math.PI / 2, Math.PI), plastic({ color: '#fff' }), count);
    this.lid = new THREE.InstancedMesh(shell(0, Math.PI / 2), plastic({ color: lid, roughness: 0.16 }), count);
    this.seam = new THREE.InstancedMesh(seam, plastic({ color: '#17121f', roughness: 0.5 }), count);
    for (const mesh of [this.cup, this.lid, this.seam]) { mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; this.group.add(mesh); }
    for (let i = 0; i < count; i++) this.color(i, '#ffffff');
  }
  place(i: number, p: THREE.Vector3, q: THREE.Quaternion, size: number) {
    this.m.compose(p, q, new THREE.Vector3(size, size, size));
    this.cup.setMatrixAt(i, this.m); this.lid.setMatrixAt(i, this.m); this.seam.setMatrixAt(i, this.m);
  }
  color(i: number, c: THREE.ColorRepresentation) { this.cup.setColorAt(i, this.c.set(c)); }
  commit() {
    for (const mesh of [this.cup, this.lid, this.seam]) mesh.instanceMatrix.needsUpdate = true;
    if (this.cup.instanceColor) this.cup.instanceColor.needsUpdate = true;
  }
  dispose() { for (const mesh of [this.cup, this.lid, this.seam]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose(); } }
}

/** Soft boxes for the reflections: a warm one above, violet and pink at the sides. */
export function studio(renderer: THREE.WebGLRenderer) {
  const s = new THREE.Scene();
  s.background = new THREE.Color('#1d0b4d');
  const box = (color: string, power: number, x: number, y: number, z: number, w: number, h: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    mesh.position.set(x, y, z); mesh.lookAt(0, 0, 0); s.add(mesh);
  };
  box('#fff3dc', 9, -2, 9, 5, 9, 4); box('#9d6bff', 5, -10, 1, 2, 4, 12); box('#ff8a6b', 4, 10, 0, 3, 3, 10); box('#ffffff', 5, 3, 3, 12, 5, 2); box('#5a2be0', 2, 0, -9, 0, 20, 20);
  const pm = new THREE.PMREMGenerator(renderer);
  const t = pm.fromScene(s, 0.03).texture;
  pm.dispose();
  return t;
}
