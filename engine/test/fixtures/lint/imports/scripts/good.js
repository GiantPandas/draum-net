import { Node3D } from 'draum';
import { Coin } from './coin.js';
import { spin as turn, VALUE } from './coin.js';
import { alpha, Beta } from './listed.js';
import Listed from './listed.js';
import { anything } from './everything.js';
import level from '../data/level.json' with { type: 'json' };

export class Board extends Node3D {
  ready() {
    this.parts = [Coin, turn, VALUE, alpha, Beta, Listed, anything, level.rows];
  }
}
