import { Node3D, Random, SpatialGrid } from 'draum';

// Classes that extend draum's classes that are no nodes: their fields may take any name.
class Die extends Random {
  type = 'd6';
  children = [1, 2, 3, 4, 5, 6];
}

class Board extends SpatialGrid {
  id = 'board-1';
}

export class Roller extends Node3D {
  rolled = 0;

  ready() {
    this.die = new Die(7);
    this.board = new Board(2);
  }

  physicsProcess() {
    this.rolled = this.die.children[Math.floor(this.die.randf() * 6)];
  }
}
