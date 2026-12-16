import { Node3D, print } from 'draum';

/** Prints the databases there at the start, then makes one: a second run prints none if each run starts empty. */
export class Saver extends Node3D {
  async ready() {
    const names = (await indexedDB.databases()).map((d) => d.name);
    print(`databases at the start: [${names.join(', ')}]`);
    await new Promise((resolve) => {
      indexedDB.open('saves').onsuccess = (e) => resolve(e.target.result.close());
    });
    print(`databases after open: [${(await indexedDB.databases()).map((d) => d.name).join(', ')}]`);
  }
}
