import { Base } from './base.js';
import { TreeData } from './tree-data.js';

// A node class reached through another game file, and a plain class that keeps its own children.
export class Enemy extends Base {
  children = [];
  path = new TreeData();
}

export class Route extends TreeData {
  parent = null;
}
