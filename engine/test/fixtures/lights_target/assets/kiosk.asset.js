import * as THREE from 'three';

// A kiosk prop exported with a preview camera and a small warm bulb inside it, as models often are.
export const asset = { format: 1, type: 'prop', name: 'Kiosk' };

export default function build() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.5, 0.6), new THREE.MeshStandardMaterial({ color: '#c44' }));
  body.name = 'body';
  body.position.y = 0.75;
  const preview = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  preview.name = 'preview';
  preview.position.set(0, 1, 1);
  const bulb = new THREE.PointLight('#ffcc88', 3, 2);
  bulb.name = 'bulb';
  bulb.position.y = 1.6;
  g.add(body, preview, bulb);
  return g;
}
