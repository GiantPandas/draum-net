// scripts/traffic.js — the traffic pool director over the scene's TrafficCar
// nodes. Moves, recycles and animates them; crash detection is the engine's
// overlap test between each car's area and the Truck's body (asked every tick,
// so a truck sitting inside a car crashes when its invulnerability ends, as
// on the original page). Near misses stay manual: once-per-pass scoring state
// plus the squeeze direction the camera leans into.
import { LANES } from './world.js';
import { TrafficCar } from './traffic_car.js';

export class Traffic {
  constructor(container, curveX = null, curveTheta = null, truck = null) {
    this.container = container;
    this.curveX = curveX || ((z) => 0);
    this.curveTheta = curveTheta || ((z) => 0);
    this.truck = truck; // the Truck node: cars ask overlapsBody(truck) for crashes
    this.cars = container.getChildren().filter((c) => c instanceof TrafficCar);
  }

  reset(truckZ) {
    for (const car of this.cars) car.park();
    // Activate a handful ahead
    for (let i = 0; i < 8; i++) this._spawn(this.cars[i], truckZ, 220 + i * 40);
  }

  _spawn(car, truckZ, zOffset) {
    // Try to find a lane without a close neighbor
    let lane = LANES[(Math.random() * LANES.length) | 0];
    for (let attempt = 0; attempt < 6; attempt++) {
      const clash = this.cars.some(
        (c) => c !== car && c.active && c.lane === lane && Math.abs(c.position.z - (truckZ + zOffset)) < 55
      );
      if (!clash) break;
      lane = LANES[(Math.random() * LANES.length) | 0];
    }
    car.lane = lane;
    const z = truckZ + zOffset + Math.random() * 60;
    car.position.set(lane + this.curveX(z), 0, z);
    car.rotation.y = this.curveTheta(z);
    car.nearDone = false;
    car.speed = car.kind === 'semi' ? 16 + Math.random() * 8 : 20 + Math.random() * 16;
    car.active = true;
    car.visible = true;
  }

  /** Returns { crashed, near } for this frame. */
  update(dt, truckZ, playerX) {
    let crashed = false;
    const near = [];

    // Swept z-span so fast frames can't tunnel past cars (near-miss window)
    const prevZ = this._prevZ === undefined ? truckZ : this._prevZ;
    this._prevZ = truckZ;
    const zLo = Math.min(prevZ, truckZ);
    const zHi = Math.max(prevZ, truckZ);

    for (const car of this.cars) {
      if (!car.active) continue;
      car.position.z += car.speed * dt;
      car.position.x = car.lane + this.curveX(car.position.z);
      car.rotation.y = this.curveTheta(car.position.z);

      // Recycle when far behind or far ahead (spawned too close after a reset)
      if (car.position.z < truckZ - 80 || car.position.z > truckZ + 620) {
        this._spawn(car, truckZ, 380 + Math.random() * 160);
        continue;
      }
      if (car.position.z < truckZ - 20) car.nearDone = false;

      // Crash: the engine's overlap test between this car's area and the Truck's body
      if (this.truck && car.overlapsBody(this.truck)) {
        crashed = true;
      } else if (!car.nearDone &&
                 car.position.z >= zLo - 4.5 && car.position.z <= zHi + 4.5 &&
                 Math.abs(car.position.x - playerX) < 3.3) {
        // Squeaked through without touching: near miss!
        car.nearDone = true;
        near.push(car);
      }

      // Wheel spin
      for (const w of car.wheels) w.rotation.x += (car.speed / 0.4) * dt;
    }
    return { crashed, near };
  }

  /** Random honk when the player is drafting close behind traffic. */
  maybeHorn(truckZ, playerX) {
    for (const car of this.cars) {
      if (car.active && car.position.z - truckZ > 2 && car.position.z - truckZ < 14 &&
          Math.abs(car.position.x - playerX) < 2.2) {
        return true;
      }
    }
    return false;
  }
}