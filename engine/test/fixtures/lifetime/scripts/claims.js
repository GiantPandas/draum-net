import { Node3D, print } from 'draum';

let gen = 0;

// The scene's HUD changes go at the reload, even those made inside the autoload Board's code (its emit, its event,
// the ready of a node it adds) and those made after a node of Board's moved into the scene. Board's own stay: an
// element it adds to the HUD does not keep out the one the scene took out, text it writes into an element the scene
// emptied is all the element shows, and so do the form values it sets.
export class Claims extends Node3D {
  ready() {
    const t = this.tree;
    const ui = t.ui;
    const style = (sel) => ui.$(sel).getAttribute('style');
    const shown = () => [
      `#total ${ui.$('#total').textContent}`,
      `#top ${ui.$('#top').textContent}`,
      `#lives ${ui.$('#lives').textContent}`,
      `#coins ${ui.$('#coins').textContent}`,
      `#over ${style('#over')}`,
      `#win ${style('#win')}`,
      `#score class ${ui.$('#score').className}`,
      `#banner ${style('#banner')}`,
      `#hint ${!!document.querySelector('#hint')} #tip ${!!document.querySelector('#tip')}`,
      `#sum ${ui.$('#sum').textContent} #sum2 ${ui.$('#sum2').textContent}`,
      `#vol ${ui.$('#vol').value} #mute ${ui.$('#mute').checked} #name "${ui.$('#name').value}"`,
    ].join(' | ');
    print(`claims ${gen} at ${t.time.toFixed(2)}: ${shown()}`);
    if (gen++ > 0) return;
    ui.set('#total', 'loading');
    ui.$('#score').classList.add('gameover');
    ui.show('#banner', true);
    ui.$('#hint').remove();
    ui.set('#sum', '');
    ui.$('#name').value = 'typed';
    t.find('Board').on('over', () => ui.show('#over', true));
    window.addEventListener('board-over', () => ui.set('#lives', 'heard'));
    t.after(0.5, () => {
      ui.set('#coins', 7);
      print(`claims ${gen - 1} before the reload: ${shown()}`);
      t.reloadCurrentScene();
    });
  }
  process() {
    if (this.tree.tick === 5) {
      this.tree.ui.set('#top', 9);
      this.tree.ui.set('#sum2', '');
    }
  }
}
