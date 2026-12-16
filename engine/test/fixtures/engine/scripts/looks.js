import { MeshInstance3D, MultiMesh3D } from 'draum';

/** A script class that gives its mesh and material as field literals. */
export class Spinner extends MeshInstance3D {
  mesh = { shape: 'torus', radius: 0.5, tube: 0.12 };
  material = { color: '#ffd166', metalness: 0.8, roughness: 0.25 };
  process(dt) {
    this.rotation.x += dt;
  }
}

/** A multimesh script whose own field has the name of one of MultiMesh3D's arrays. */
export class Clash extends MultiMesh3D {
  speed = 3;
}

/** A box whose material map is a field literal: the image is not named in any scene's props. */
export class Striped extends MeshInstance3D {
  mesh = { shape: 'box', size: [2, 1, 1] };
  material = { map: 'textures/stripes.png', roughness: 0.5 };
}

/** A field literal whose map names a file the game does not have. */
export class Unmapped extends MeshInstance3D {
  mesh = { shape: 'box' };
  material = { map: 'textures/nope.png' };
}
