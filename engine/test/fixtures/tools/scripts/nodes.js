import { CharacterBody3D, Input, Node3D, print } from 'draum';

export class Route {
  points = [];
}

export class Walker extends CharacterBody3D {
  speed = 4;
  route = new Route();
  seen = new Map([['start', 0]]);
  tags = new Set(['walker', 'player']);
  byName = new Map([['home', new Route()]]);
  stops = [new Route(), new Route(), new Route()];
  steps = [1, 2, 3];

  ready() {
    const marker = new Node3D();
    marker.name = 'Marker';
    this.addChild(marker);
    print('walker ready at', this.position.x);
  }

  physicsProcess(dt) {
    this.velocity.x = Input.getAxis('left', 'right') * this.speed;
    this.velocity.y = this.isOnFloor() ? 0 : this.velocity.y + this.tree.gravity * dt;
    this.moveAndSlide();
  }
}
