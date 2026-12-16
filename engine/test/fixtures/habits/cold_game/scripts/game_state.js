import { Node3D } from 'draum';

/** Lives above the scenes, so the best run survives a restart. */
export class GameState extends Node3D {
  bestWave = 0;
  bestKills = 0;

  record(wave, kills) {
    this.bestWave = Math.max(this.bestWave, wave);
    this.bestKills = Math.max(this.bestKills, kills);
  }
}
