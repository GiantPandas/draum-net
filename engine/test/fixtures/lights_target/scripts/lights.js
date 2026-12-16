import { SpotLight3D } from 'draum';

/** Declares its direction as a class field, with one number missing. */
export class BadSpot extends SpotLight3D {
  direction = [0, -1];
}

/** Declares its target as a class field. */
export class FieldSpot extends SpotLight3D {
  target = [0, 0, 0];
}
