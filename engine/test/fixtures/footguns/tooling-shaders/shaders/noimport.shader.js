// A shader whose module does not import: it never builds.
import { NoSuchMaterial } from 'three';

export const shader = { format: 1, kind: 'material', name: 'No import' };
export const params = { speed: 1 };

export default function material() {
  return new NoSuchMaterial();
}
