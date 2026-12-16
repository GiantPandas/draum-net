import { Node3D } from 'draum';

export class Saves extends Node3D {
  ready() {
    const req = indexedDB.open('saves');
    req.onsuccess = () => (this.db = req.result);
    localStorage.setItem('best', '0');
    // habit-ok: indexeddb
    this.factory = window.indexedDB;
  }
}
