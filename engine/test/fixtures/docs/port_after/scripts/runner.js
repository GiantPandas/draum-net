import * as THREE from 'three';
import { Node3D } from 'draum';

// ---------- Config ----------
const LANE_WIDTH = 2.5;
const LANES = [-LANE_WIDTH, 0, LANE_WIDTH];
const GRAVITY = -30;
const JUMP_VELOCITY = 12;
const START_SPEED = 15;
const SPEED_INCREASE = 0.5;
const SPAWN_DISTANCE = -80;
const DESPAWN_Z = 10;
const SPAWN_INTERVAL = 1.2;

// ---------- Obstacles ----------
const obstacleGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5);
const obstacleMat = new THREE.MeshStandardMaterial({ color: 0xe53935 });

export class Runner extends Node3D {
  // ---------- State ----------
  currentLane = 1;
  targetX = LANES[1];
  velocityY = 0;
  isJumping = false;
  speed = START_SPEED;
  score = 0;
  spawnTimer = 0;
  gameOver = false;
  obstacles = [];

  ready() {
    // ---------- Camera ----------
    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200);
    camera.position.set(0, 5, 10);
    camera.lookAt(0, 1, -5);
    this.add(camera);

    // ---------- Lights ----------
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
    this.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.0);
    sun.position.set(5, 15, 5);
    sun.castShadow = true;
    sun.shadow.camera.left = -15;
    sun.shadow.camera.right = 15;
    sun.shadow.camera.top = 15;
    sun.shadow.camera.bottom = -15;
    this.add(sun);

    // ---------- Ground ----------
    const groundGeo = new THREE.PlaneGeometry(12, 200);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x3a7d44 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -80;
    ground.receiveShadow = true;
    this.add(ground);

    // Lane markers
    const markerMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    for (const x of [-LANE_WIDTH / 2, LANE_WIDTH / 2]) {
      const marker = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 200), markerMat);
      marker.position.set(x, 0.01, -80);
      this.add(marker);
    }

    // ---------- Player ----------
    const playerGeo = new THREE.BoxGeometry(1, 1, 1);
    const playerMat = new THREE.MeshStandardMaterial({ color: 0x2196f3 });
    this.player = new THREE.Mesh(playerGeo, playerMat);
    this.player.position.set(0, 0.5, 0);
    this.player.castShadow = true;
    this.add(this.player);

    // ---------- HUD ----------
    this.scoreEl = document.getElementById('score');
    this.gameOverEl = document.getElementById('gameover');
    this.finalEl = document.getElementById('final');

    // ---------- Input ----------
    window.addEventListener('keydown', (e) => {
      if (this.gameOver) {
        if (e.code === 'KeyR' || e.code === 'Space') this.restart();
        return;
      }
      switch (e.code) {
        case 'ArrowLeft': case 'KeyA': this.moveLeft(); break;
        case 'ArrowRight': case 'KeyD': this.moveRight(); break;
        case 'ArrowUp': case 'KeyW': case 'Space': this.jump(); break;
      }
    });
    this.gameOverEl.addEventListener('click', () => this.restart());

    // ---------- Collision ----------
    this.playerBox = new THREE.Box3();
    this.obstacleBox = new THREE.Box3();
  }

  spawnObstacle() {
    const lane = Math.floor(Math.random() * 3);
    const obstacle = new THREE.Mesh(obstacleGeo, obstacleMat);
    obstacle.position.set(LANES[lane], 0.75, SPAWN_DISTANCE);
    obstacle.castShadow = true;
    this.add(obstacle);
    this.obstacles.push(obstacle);

    // Sometimes spawn a second obstacle in another lane
    if (Math.random() < 0.3) {
      const lane2 = (lane + 1 + Math.floor(Math.random() * 2)) % 3;
      const obstacle2 = new THREE.Mesh(obstacleGeo, obstacleMat);
      obstacle2.position.set(LANES[lane2], 0.75, SPAWN_DISTANCE);
      obstacle2.castShadow = true;
      this.add(obstacle2);
      this.obstacles.push(obstacle2);
    }
  }

  // ---------- Input ----------
  moveLeft() {
    if (this.currentLane > 0) { this.currentLane--; this.targetX = LANES[this.currentLane]; }
  }
  moveRight() {
    if (this.currentLane < 2) { this.currentLane++; this.targetX = LANES[this.currentLane]; }
  }
  jump() {
    if (!this.isJumping) { this.velocityY = JUMP_VELOCITY; this.isJumping = true; }
  }

  // ---------- Collision ----------
  checkCollisions() {
    this.playerBox.setFromObject(this.player);
    for (const obstacle of this.obstacles) {
      this.obstacleBox.setFromObject(obstacle);
      if (this.playerBox.intersectsBox(this.obstacleBox)) return true;
    }
    return false;
  }

  // ---------- Game over / restart ----------
  endGame() {
    this.gameOver = true;
    this.finalEl.textContent = 'Score: ' + Math.floor(this.score);
    this.gameOverEl.style.display = 'flex';
  }

  restart() {
    for (const obstacle of this.obstacles) this.remove(obstacle);
    this.obstacles.length = 0;
    this.currentLane = 1;
    this.targetX = LANES[this.currentLane];
    this.player.position.set(0, 0.5, 0);
    this.velocityY = 0;
    this.isJumping = false;
    this.speed = START_SPEED;
    this.score = 0;
    this.spawnTimer = 0;
    this.gameOver = false;
    this.gameOverEl.style.display = 'none';
    this.scoreEl.textContent = 'Score: 0';
  }

  // ---------- Update ----------
  update(dt) {
    // Lane switching (smooth)
    this.player.position.x += (this.targetX - this.player.position.x) * Math.min(1, dt * 12);

    // Jumping
    if (this.isJumping) {
      this.velocityY += GRAVITY * dt;
      this.player.position.y += this.velocityY * dt;
      if (this.player.position.y <= 0.5) {
        this.player.position.y = 0.5;
        this.velocityY = 0;
        this.isJumping = false;
      }
    }

    // Spawn obstacles
    this.spawnTimer += dt;
    if (this.spawnTimer >= SPAWN_INTERVAL) {
      this.spawnTimer = 0;
      this.spawnObstacle();
    }

    // Move obstacles toward the player
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obstacle = this.obstacles[i];
      obstacle.position.z += this.speed * dt;
      if (obstacle.position.z > DESPAWN_Z) {
        this.remove(obstacle);
        this.obstacles.splice(i, 1);
      }
    }

    // Speed up over time
    this.speed += SPEED_INCREASE * dt;

    // Score
    this.score += dt * 10;
    this.scoreEl.textContent = 'Score: ' + Math.floor(this.score);

    if (this.checkCollisions()) this.endGame();
  }

  // ---------- Loop: the engine calls process(dt) once per tick ----------
  process(dt) {
    if (!this.gameOver) this.update(dt);
  }
}
