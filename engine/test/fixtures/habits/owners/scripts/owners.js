import { Node3D } from 'draum';

// What the timers of nodes that left the tree did.
export const counts = { bullet: 0, intervals: 0, frames: 0, afters: 0 };

// Habit: a sleep loop in an async ready(). Each timer is set by the code after the previous one's await.
export class Sleeper extends Node3D {
  sleeps = [];
  async ready() {
    for (;;) {
      await new Promise((r) => setTimeout(r, 250));
      this.sleeps.push(this.tree.tick);
    }
  }
}

// Habit: a bullet added to the root (tree.root.addChild, as get_tree().root.add_child in Godot). Its interval stops
// when it frees itself at 0.25 s.
export class Bullet extends Node3D {
  ready() {
    setInterval(() => counts.bullet++, 100);
    this.after(0.25, () => this.queueFree());
  }
}

// Frees itself at 0.3 s. Its timeout (the scene's) fires at 0.5 s and sets an interval, a frame loop and a this.after
// for a node that is gone.
export class Bomb extends Node3D {
  ready() {
    setTimeout(() => {
      setInterval(() => counts.intervals++, 100);
      const loop = () => {
        counts.frames++;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      this.after(0.1, () => counts.afters++);
    }, 500);
    this.after(0.3, () => this.queueFree());
  }
}

// A frame loop that Director's frame stops at tick 30.
export class Spinner extends Node3D {
  frames = 0;
  rafId = 0;
  ready() {
    const loop = () => {
      this.frames++;
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }
}

// Adds the bullet, cancels Spinner's next frame from its own frame at tick 30 (its frame comes first), and changes
// to scene b at 1 s.
export class Director extends Node3D {
  ready() {
    this.tree.root.addChild(new Bullet());
    const loop = () => {
      if (this.tree.tick === 30) cancelAnimationFrame(this.tree.find('Spinner').rafId);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  process() {
    if (this.tree.tick === 60) this.tree.changeScene('scenes/b.scene.js');
  }
}

// Pauses the tree in the tick at 2 s and lifts the pause in the tick at 3 s.
export class Pauser extends Node3D {
  process() {
    if (this.tree.tick === 120) this.tree.paused = true;
    if (this.tree.tick === 180) this.tree.paused = false;
  }
}

// Shows the counts.
export class Tally extends Node3D {
  bullet = 0;
  intervals = 0;
  frames = 0;
  afters = 0;
  process() {
    Object.assign(this, counts);
  }
}
