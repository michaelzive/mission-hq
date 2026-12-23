import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * One character's fitted gear on the live stage: every item is loaded and hung on the character's own skeleton once,
 * then shown or hidden. Hidden items cost nothing to render.
 */
export class GearRack {
  private readonly items = new Map<string, THREE.Object3D>();
  private readonly tints = new Set<THREE.MeshStandardMaterial>();
  private readonly closedHats: string[];
  /** The character's meshes, with how many index entries stay visible under a closed hat. */
  private hair: { geometry: THREE.BufferGeometry; visible: number } | null = null;

  static async load(url: string, model: THREE.Object3D): Promise<GearRack> {
    return new GearRack((await new GLTFLoader().loadAsync(url)).scene, model);
  }

  private constructor(private readonly scene: THREE.Group, model: THREE.Object3D) {
    const info = this.info();
    this.closedHats = info.closedHats;
    this.sortHair(model, info);

    const bones = new Map<string, THREE.Bone>();
    model.traverse(o => { if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone); });
    const meshes: THREE.SkinnedMesh[] = [];
    scene.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh); });
    for (const mesh of meshes) {
      // An item with several materials arrives as a group of meshes under the item's name.
      const item = /^[a-z]+_[a-z]+$/.test(mesh.name) ? mesh : mesh.parent!;
      if (!this.items.has(item.name)) { item.visible = false; this.items.set(item.name, item); }
      // Follow the character's bones rather than the still copy that came with the gear.
      const own = mesh.skeleton;
      mesh.bind(new THREE.Skeleton(own.bones.map(b => bones.get(b.name) ?? b), own.boneInverses), mesh.bindMatrix);
      mesh.castShadow = true;
      mesh.frustumCulled = false; // its resting bounds don't follow the moves
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (material.name.startsWith('tint')) {
        material.userData['originalColour'] ??= material.color.clone();
        this.tints.add(material);
      }
    }
    for (const item of this.items.values()) model.add(item);
  }

  /** Shows exactly these items; colour paints their coloured parts, null gives them back their own. */
  wear(ids: string[], colour: string | null) {
    for (const [id, item] of this.items) item.visible = ids.includes(id);
    for (const m of this.tints) {
      const original = m.userData['originalColour'] as THREE.Color;
      if (colour) m.color.set(colour); else m.color.copy(original);
      if (m.name.startsWith('tint_dark') && colour) m.color.multiplyScalar(0.72);
    }
    this.hair?.geometry.setDrawRange(0, ids.some(id => this.closedHats.includes(id)) ? this.hair.visible : Infinity);
  }

  private info() {
    let found: Record<string, unknown> = {};
    this.scene.traverse(o => { if (o.userData['hiddenTriangles']) found = o.userData; });
    return { hidden: (found['hiddenTriangles'] ?? '') as string, count: (found['triangleCount'] ?? 0) as number, closedHats: (found['closedHats'] ?? []) as string[] };
  }

  /** Moves the triangles a closed hat hides to the end of the character's index, so hiding them is only a shorter draw. */
  private sortHair(model: THREE.Object3D, info: { hidden: string; count: number }) {
    let mesh: THREE.Mesh | null = null;
    model.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh ??= o as THREE.SkinnedMesh; });
    const geometry = (mesh as THREE.Mesh | null)?.geometry, index = geometry?.index;
    // A different count means the character was exported again without its gear; leave its hair alone.
    if (!geometry || !index || index.count !== info.count * 3) return;
    const bits = Uint8Array.from(atob(info.hidden), c => c.charCodeAt(0));
    const kept: number[] = [], hidden: number[] = [];
    for (let t = 0; t < info.count; t++) {
      (bits[t >> 3] >> (t & 7) & 1 ? hidden : kept).push(index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2));
    }
    index.array.set([...kept, ...hidden]);
    index.needsUpdate = true;
    this.hair = { geometry, visible: kept.length };
  }
}
