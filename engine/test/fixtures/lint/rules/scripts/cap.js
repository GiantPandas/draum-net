import { Node3D } from 'draum';

// five sites of one rule: three are listed, then one line for the other two
export class Requests extends Node3D {
  ready() {
    this.a = new XMLHttpRequest();
    this.b = new XMLHttpRequest();
    this.c = new XMLHttpRequest();
    this.d = new XMLHttpRequest();
    this.e = new XMLHttpRequest();
  }
}
