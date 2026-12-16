import { Node3D } from 'draum';

// A node class reached through a class of the same file.
class Inner extends Node3D {}

export class Base extends Inner {
  layers = 2;
}
