import { Area3D } from 'draum';

// Fields named like Object3D and Node3D members, beside ones that are fine.
export class Coin extends Area3D {
  id = 0;
  value = 1;
  up = [0, 1, 0];
  tree = null;
  #parent = null;
  static type = 'coin';
}
