import { Node3D } from 'draum';

// Each async callback throws after its first await: the error is the game's, as one before the await would be.
export class Asy extends Node3D {
  async process() {
    if (this.tree.tick !== 10) return;
    await null;
    throw new Error('process broke after an await');
  }

  async physicsProcess() {
    if (this.tree.tick !== 20) return;
    await null;
    throw new Error('physicsProcess broke after an await');
  }

  ready() {
    setInterval(async () => {
      await null;
      throw new Error('interval rejected');
    }, 500);
    window.addEventListener('keydown', async () => {
      await null;
      throw new Error('listener rejected');
    });
    this.on('hit', async () => {
      await null;
      throw new Error('handler rejected');
    });
    this.tree.after(0.3, () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' }));
      this.emit('hit');
    });
  }
}
