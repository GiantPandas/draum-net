// scripts/truck.js — the player's truck: a skap asset riding an AnimatableBody3D.
// The body sits on layer 4, the layer the pickup and traffic areas watch
// (their mask is 4), so engine physics reports what the truck touches.
// Turnpike drives the pose and the look fields every tick; this script keeps
// the model in step: wheel clip rate, brake lights, boost underglow.
import { AnimatableBody3D } from 'draum';

export class Truck extends AnimatableBody3D {
  layer = 4;          // the player layer: nothing else uses it
  driveSpeed = 0;     // m/s — Turnpike sets it every tick while playing
  brakeOn = false;    // tail lights flare while braking
  hot = false;        // boost: hotter underglow
  wheelRadius = 0.46;

  asset = null;       // the Asset node (Model child)
  truckModel = null;  // its built root
  brakeMat = null;
  underLight = null;
  glowStrip = null;

  ready() {
    this.asset = this.$('Model');
    this.truckModel = this.asset.model;
    if (this.asset.status !== 'broken' && this.asset.clips.includes('drive')) {
      this.asset.play('drive'); // loops; playback speed is the wheel rate
    }
    // The engine clones the built asset, and three.js clones do not re-link
    // SpotLight.target — left alone the headlights aim at the world origin,
    // i.e. backwards once the truck drives off. Re-link inside the instance.
    for (const side of ['L', 'R']) {
      const spot = this.truckModel?.getObjectByName(`HeadlightSpot${side}`);
      const tgt = this.truckModel?.getObjectByName(`HeadTarget${side}`);
      if (spot && tgt) spot.target = tgt;
    }
    this.brakeMat = this.truckModel?.getObjectByName('BrakeLightL')?.material ?? null;
    this.underLight = this.truckModel?.getObjectByName('UnderLight') ?? null;
    this.glowStrip = this.truckModel?.getObjectByName('GlowStrip') ?? null;
  }

  process() {
    if (!this.asset || this.asset.status === 'broken') return;
    // The drive clip turns 2π per clip-second: playback rate = ω / 2π = v / (r · 2π)
    this.asset.speed = this.driveSpeed / (this.wheelRadius * Math.PI * 2);
    if (this.brakeMat) this.brakeMat.emissiveIntensity = this.brakeOn ? 3.2 : 1.1;
    if (this.underLight) this.underLight.intensity = this.hot ? 9 : 4;
    if (this.glowStrip) this.glowStrip.material.opacity = this.hot ? 0.35 : 0.16;
  }
}