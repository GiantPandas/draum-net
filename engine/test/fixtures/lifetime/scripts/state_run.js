import { Node3D, print } from 'draum';

let gen = 0;
let heard = 0;

// Collects a coin, then loses a life and restarts, three times. State's HUD (written in its methods), Saver's (after
// its awaits) and Radio's (in its constructor) stay through the reloads. Its handler of State's signal goes with it.
export class Run extends Node3D {
  ready() {
    const t = this.tree;
    const ui = t.ui;
    const st = t.find('State');
    const text = (sel) => ui.$(sel).textContent;
    const has = (sel) => !!document.querySelector(sel);
    print(
      `run ${gen} at ${t.time.toFixed(2)}: points ${text('#points')} left ${text('#left')} (State ${st.score} ${st.lives} pops ${st.pops} heard ${heard})` +
        ` saved ${text('#saved')} ${has('#save-panel')} slept ${text('#slept')} ${has('#nap-panel')} station ${text('#station')} ${has('#radio-dial')}`,
    );
    st.on('scored', () => heard++);
    if (gen++ > 2) return;
    t.after(0.2, () => st.addScore(10));
    t.after(0.4, () => {
      st.loseLife();
      t.reloadCurrentScene();
    });
  }
}
