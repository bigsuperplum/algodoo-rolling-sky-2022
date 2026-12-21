import Matter from 'matter-js';
import decomp from 'poly-decomp';
import type {
  BallStatus,
  CameraMode,
  ClassicSceneData,
  EngineSnapshot,
  RawEntity,
  RawHinge,
  RawLaser,
  RawPen,
} from './types.ts';

const PHYS_SCALE = 10; // 1 Algodoo meter = 10 Matter.js units
const FIXED_DT = 1 / 60;
const FIXED_DT_MS = 1000 / 60;
const GRAVITY_Y = (9.8 * PHYS_SCALE) / 3600 / (0.001 * FIXED_DT_MS * FIXED_DT_MS);
const STAGE_CENTER_X = -110.6;

export const STAGES = [
  { name: '山丘', yTop: -365, yBot: -430, yCenter: -397.6, gVar: 'g6', target: 12 },
  { name: '天空', yTop: -437, yBot: -500, yCenter: -468.5, gVar: 'g7', target: 11 },
  { name: '森林', yTop: -507, yBot: -570, yCenter: -537.9, gVar: 'g8', target: 10 },
  { name: '幻想', yTop: -577, yBot: -640, yCenter: -607.3, gVar: 'g9', target: 9 },
  { name: '火山', yTop: -646, yBot: -710, yCenter: -677.1, gVar: 'g10', target: 8 },
  { name: '沙漠', yTop: -717, yBot: -780, yCenter: -747.2, gVar: 'g11', target: 7 },
  { name: '沙漠2', yTop: -787, yBot: -850, yCenter: -816.5, gVar: 'g12', target: 6 },
  { name: '城市', yTop: -855, yBot: -916, yCenter: -884.1, gVar: 'g13', target: 5 },
  { name: '科技', yTop: -921, yBot: -985, yCenter: -952.3, gVar: 'g14', target: 4 },
  { name: '俄罗斯方块1', yTop: -991, yBot: -1055, yCenter: -1022.6, gVar: 'g15', target: 3 },
  { name: '俄罗斯方块2', yTop: -1062, yBot: -1126, yCenter: -1092.8, gVar: 'g16', target: 2 },
  { name: '电子迷宫', yTop: -1132, yBot: -1198, yCenter: -1163.2, gVar: 'g17', target: 1 },
] as const;

const CONGRATS_Y = -1232.6;

// Right-side Algodoo camera sync chute entities (purple ball, 13 yellow stoppers, outer chute wall):
// keep full physics & gate logic running silently, but hide their visual rendering!
const HIDDEN_RENDER_IDS = new Set<number>([
  124,
  130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142,
  2355873,
]);

/**
 * Fix Matter.js issue #227 (tangentImpulse erroneously reuses normal effective mass `oAcN` instead of `oAcT`).
 * Without this fix, true Algodoo 2D solid disk inertia `I = 0.5 * m * r^2` overshoots tangent friction by 3x,
 * causing rolling balls to explode backwards / spin wildly too fast on gentle slopes!
 */
let _resolverPatched = false;
function installExactRollingResolver(): void {
  if (_resolverPatched) return;
  _resolverPatched = true;
  const decompLib = (decomp as unknown as { default?: unknown }).default ?? decomp;
  Matter.Common.setDecomp(decompLib);
  const R = Matter.Resolver as unknown as {
    _restingThresh: number;
    _restingThreshTangent: number;
    _frictionNormalMultiplier: number;
    _frictionMaxStatic: number;
    solveVelocity: (pairs: unknown[], delta: number) => void;
  };
  const baseDelta = (Matter.Common as unknown as { _baseDelta?: number })._baseDelta ?? 1000 / 60;

  R.solveVelocity = function (pairs: unknown[], delta: number): void {
    const timeScale = delta / baseDelta;
    const restingThresh = -R._restingThresh * timeScale;

    for (let i = 0; i < pairs.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pair = pairs[i] as any;
      if (!pair.isActive || pair.isSensor) continue;

      const collision = pair.collision;
      const bodyA = collision.parentA;
      const bodyB = collision.parentB;
      const normalX = collision.normal.x;
      const normalY = collision.normal.y;
      const tangentX = collision.tangent.x;
      const tangentY = collision.tangent.y;
      const inverseMassTotal = pair.inverseMass;
      const contacts = pair.contacts;
      const contactCount = pair.contactCount;
      const contactShare = 1 / contactCount;

      const bodyAVelocityX = bodyA.position.x - bodyA.positionPrev.x;
      const bodyAVelocityY = bodyA.position.y - bodyA.positionPrev.y;
      const bodyAAngularVelocity = bodyA.angle - bodyA.anglePrev;
      const bodyBVelocityX = bodyB.position.x - bodyB.positionPrev.x;
      const bodyBVelocityY = bodyB.position.y - bodyB.positionPrev.y;
      const bodyBAngularVelocity = bodyB.angle - bodyB.anglePrev;

      for (let j = 0; j < contactCount; j++) {
        const contact = contacts[j];
        const contactVertex = contact.vertex;

        let offsetAX = contactVertex.x - bodyA.position.x;
        let offsetAY = contactVertex.y - bodyA.position.y;
        let offsetBX = contactVertex.x - bodyB.position.x;
        let offsetBY = contactVertex.y - bodyB.position.y;

        // Exact analytic circle contact point for balls: normal ALWAYS passes through ball center
        // (eliminates fake 128-gon polygon-facet rolling resistance on gentle 2.8°–3.8° ramps!)
        if (bodyA._ballRadiusPx) {
          const s = offsetAX * normalX + offsetAY * normalY >= 0 ? 1 : -1;
          offsetAX = s * bodyA._ballRadiusPx * normalX;
          offsetAY = s * bodyA._ballRadiusPx * normalY;
        }
        if (bodyB._ballRadiusPx) {
          const s = offsetBX * normalX + offsetBY * normalY >= 0 ? 1 : -1;
          offsetBX = s * bodyB._ballRadiusPx * normalX;
          offsetBY = s * bodyB._ballRadiusPx * normalY;
        }

        const velocityPointAX = bodyAVelocityX - offsetAY * bodyAAngularVelocity;
        const velocityPointAY = bodyAVelocityY + offsetAX * bodyAAngularVelocity;
        const velocityPointBX = bodyBVelocityX - offsetBY * bodyBAngularVelocity;
        const velocityPointBY = bodyBVelocityY + offsetBX * bodyBAngularVelocity;

        const relativeVelocityX = velocityPointAX - velocityPointBX;
        const relativeVelocityY = velocityPointAY - velocityPointBY;

        const normalVelocity = normalX * relativeVelocityX + normalY * relativeVelocityY;
        const tangentVelocity = tangentX * relativeVelocityX + tangentY * relativeVelocityY;

        const oAcN = offsetAX * normalY - offsetAY * normalX;
        const oBcN = offsetBX * normalY - offsetBY * normalX;
        const share =
          contactShare /
          (inverseMassTotal + bodyA.inverseInertia * oAcN * oAcN + bodyB.inverseInertia * oBcN * oBcN);

        // Exact tangent effective mass (uses oAcT/oBcT instead of oAcN/oBcN!)
        const oAcT = offsetAX * tangentY - offsetAY * tangentX;
        const oBcT = offsetBX * tangentY - offsetBY * tangentX;
        const tShare =
          contactShare /
          (inverseMassTotal + bodyA.inverseInertia * oAcT * oAcT + bodyB.inverseInertia * oBcT * oBcT);

        let normalImpulse: number;
        let tangentImpulse: number;

        if (normalVelocity < restingThresh) {
          // Active bounce: apply exact restitution & single-shot Coulomb friction
          normalImpulse = (1 + pair.restitution) * normalVelocity * share;
          contact.normalImpulse = 0;
          // On super-trampolines (rest > 1.0), scale Coulomb spin-to-vx impulse by real restitution (capped at 4.0)
          const effRest = Math.max(
            pair.restitution,
            Math.min(4.0, Math.max(bodyA._superRest ?? 0, bodyB._superRest ?? 0))
          );
          const maxCoulomb = pair.friction * Math.abs((1 + effRest) * normalVelocity * share);
          tangentImpulse = Math.max(-maxCoulomb, Math.min(maxCoulomb, tangentVelocity * tShare));
          contact.tangentImpulse = 0;
        } else {
          // Resting / rolling contact: exact Sequential-Impulse Coulomb friction |J_t| <= mu * |J_n|
          // (fixes Matter.js's separation-based static friction welding that froze touching balls on slopes!)
          const oldNormal = contact.normalImpulse;
          contact.normalImpulse = Math.min(0, oldNormal + normalVelocity * share);
          normalImpulse = contact.normalImpulse - oldNormal;

          const maxCoulomb = pair.friction * Math.abs(contact.normalImpulse);
          const oldTangent = contact.tangentImpulse;
          const nextTangent = oldTangent + tangentVelocity * tShare;
          contact.tangentImpulse = Math.max(-maxCoulomb, Math.min(maxCoulomb, nextTangent));
          tangentImpulse = contact.tangentImpulse - oldTangent;
        }

        const impulseX = normalX * normalImpulse + tangentX * tangentImpulse;
        const impulseY = normalY * normalImpulse + tangentY * tangentImpulse;

        if (!(bodyA.isStatic || bodyA.isSleeping)) {
          bodyA.positionPrev.x += impulseX * bodyA.inverseMass;
          bodyA.positionPrev.y += impulseY * bodyA.inverseMass;
          bodyA.anglePrev += (offsetAX * impulseY - offsetAY * impulseX) * bodyA.inverseInertia;
        }
        if (!(bodyB.isStatic || bodyB.isSleeping)) {
          bodyB.positionPrev.x -= impulseX * bodyB.inverseMass;
          bodyB.positionPrev.y -= impulseY * bodyB.inverseMass;
          bodyB.anglePrev -= (offsetBX * impulseY - offsetBY * impulseX) * bodyB.inverseInertia;
        }
      }
    }
  };
}

interface RuntimeEntity {
  raw: RawEntity;
  alive: boolean;
  algPos: [number, number];
  algAngle: number;
  algVel: [number, number];
  col: [number, number, number, number];
  body: Matter.Body | null;
  centroidOffset: [number, number]; // Algodoo local (lx, ly) of Matter body origin
  ttl: number | null;
  isBall: boolean;
  isKinematic: boolean;
  isHinged: boolean;
  name: string;
  stageIdx: number;
  eliminated: boolean;
  eliminatedAt?: number;
  finalRank?: number;
  stuckTime: number;
  hitFlash: number;
}

interface RuntimeHinge {
  raw: RawHinge;
  ent: RuntimeEntity;
  pivotWorld: [number, number];
  p0: [number, number];
  hubRadius: number;
  omega: number; // Algodoo rad/s (+CCW)
  baseAngle: number;
  angle: number;
}

interface RuntimeLaser {
  raw: RawLaser;
  anchor: RuntimeEntity | null;
  alive: boolean;
  ox: number;
  oy: number;
  ex: number;
  ey: number;
  dx: number;
  dy: number;
}

interface Spark {
  x: number; // Algodoo world
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

interface TrailPt {
  x: number;
  y: number;
  age: number;
}

function algToPhys(x: number, y: number): { x: number; y: number } {
  return { x: x * PHYS_SCALE, y: -y * PHYS_SCALE };
}

function physToAlg(x: number, y: number): [number, number] {
  return [x / PHYS_SCALE, -y / PHYS_SCALE];
}

function cleanName(texName?: string, id?: number): string {
  if (!texName) return `Ball ${id ?? 0}`;
  return texName.replace(/\.(png|jpg|jpeg|webp)$/i, '');
}

function rgbaStr(c: [number, number, number, number], alphaMult = 1): string {
  const r = Math.max(0, Math.min(255, Math.round(c[0] * 255)));
  const g = Math.max(0, Math.min(255, Math.round(c[1] * 255)));
  const b = Math.max(0, Math.min(255, Math.round(c[2] * 255)));
  const a = Math.max(0, Math.min(1, c[3] * alphaMult));
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

function rayCircleIntersect(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  cx: number,
  cy: number,
  r: number,
  maxD: number
): number | null {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / 2;
  if (t >= 0 && t <= maxD) return t;
  return null;
}

function rayBoxIntersect(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  bx: number,
  by: number,
  ang: number,
  w: number,
  h: number,
  maxD: number
): number | null {
  const cos = Math.cos(-ang);
  const sin = Math.sin(-ang);
  const rx = ox - bx;
  const ry = oy - by;
  const lox = rx * cos - ry * sin;
  const loy = rx * sin + ry * cos;
  const ldx = dx * cos - dy * sin;
  const ldy = dx * sin + dy * cos;
  const hw = w / 2;
  const hh = h / 2;

  let tmin = 0;
  let tmax = maxD;
  if (Math.abs(ldx) < 1e-8) {
    if (lox < -hw || lox > hw) return null;
  } else {
    let t1 = (-hw - lox) / ldx;
    let t2 = (hw - lox) / ldx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (Math.abs(ldy) < 1e-8) {
    if (loy < -hh || loy > hh) return null;
  } else {
    let t1 = (-hh - loy) / ldy;
    let t2 = (hh - loy) / ldy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin >= 0 && tmin <= maxD ? tmin : null;
}

function rayPolyIntersect(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  px: number,
  py: number,
  ang: number,
  verts: [number, number][],
  maxD: number
): number | null {
  if (verts.length < 3) return null;
  const cos = Math.cos(-ang);
  const sin = Math.sin(-ang);
  const rx = ox - px;
  const ry = oy - py;
  const lox = rx * cos - ry * sin;
  const loy = rx * sin + ry * cos;
  const ldx = dx * cos - dy * sin;
  const ldy = dx * sin + dy * cos;

  let best: number | null = null;
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const denom = ldx * ey - ldy * ex;
    if (Math.abs(denom) < 1e-8) continue;
    const qx = a[0] - lox;
    const qy = a[1] - loy;
    const t = (qx * ey - qy * ex) / denom;
    const u = (qx * ldy - qy * ldx) / denom;
    if (t >= 0 && t <= maxD && u >= 0 && u <= 1) {
      if (best === null || t < best) best = t;
    }
  }
  return best;
}

function entityWorldBBox(ent: RuntimeEntity): [number, number, number, number] {
  const [x, y] = ent.algPos;
  const r = ent.raw;
  if (r.type === 'Circle' && r.r !== undefined) {
    return [x - r.r, y - r.r, x + r.r, y + r.r];
  }
  if (r.type === 'Box' && r.size) {
    const [w, h] = r.size;
    const c = Math.abs(Math.cos(ent.algAngle));
    const s = Math.abs(Math.sin(ent.algAngle));
    const hx = (w * c + h * s) / 2;
    const hy = (w * s + h * c) / 2;
    return [x - hx, y - hy, x + hx, y + hy];
  }
  if (r.bbox) {
    const [minx, miny, maxx, maxy] = r.bbox;
    const hx = Math.max(Math.abs(minx), Math.abs(maxx));
    const hy = Math.max(Math.abs(miny), Math.abs(maxy));
    return [x - hx, y - hy, x + hx, y + hy];
  }
  return [x - 1, y - 1, x + 1, y + 1];
}

function aabbOverlap(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export class ClassicAlgodooEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sceneData: ClassicSceneData | null = null;
  private textures = new Map<string, HTMLImageElement>();
  private onSnapshot: (snap: EngineSnapshot) => void;

  private physics!: Matter.Engine;
  private entities: RuntimeEntity[] = [];
  private byId = new Map<number, RuntimeEntity>();
  private byBodyId = new Map<number, RuntimeEntity>();
  private drawList: RuntimeEntity[] = [];
  private balls: RuntimeEntity[] = [];
  private movers: RuntimeEntity[] = [];
  private wrapTriggers: RuntimeEntity[] = [];
  private hinges: RuntimeHinge[] = [];
  private lasers: RuntimeLaser[] = [];
  private vars: Record<string, number> = {};
  private sparks: Spark[] = [];
  private trails = new Map<number, TrailPt[]>();
  private penByGeom = new Map<number, RawPen>();
  private triggerCooldown = new Map<string, number>();
  // Apply onCollide / super-bounce velocities AFTER Matter.Engine.update so Resolver.solveVelocity never eats tangent velocity!
  // A `null` component preserves Matter's exact post-solver velocity along that axis (e.g. spin-to-vx floor friction on trampolines!).
  private pendingVel = new Map<number, [number | null, number | null, boolean?]>();

  private running = false;
  private paused = false;
  private elapsed = 0;
  private simTime = 0;
  private speed = 1;
  private simAccum = 0;
  private lastRafTime = 0;
  private rafId = 0;
  private lastSnapTime = 0;
  private winner: BallStatus | null = null;

  // Camera in Algodoo world coordinates (Y-up)
  private camMode: CameraMode = 'follow';
  private camX = STAGE_CENTER_X;
  private camY = -397.6;
  private camZoom = 9.5; // CSS pixels per Algodoo meter
  private targetCamX = STAGE_CENTER_X;
  private targetCamY = -397.6;
  private targetCamZoom = 9.5;

  private viewW = 1280;
  private viewH = 720;
  private dpr = 1;

  // Pointer drag & two-finger pinch state
  private activePointers = new Map<number, { x: number; y: number }>();
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragLastX = 0;
  private dragLastY = 0;
  private pinchLastDist = 0;
  private pinchLastMidX = 0;
  private pinchLastMidY = 0;

  constructor(canvas: HTMLCanvasElement, onSnapshot: (snap: EngineSnapshot) => void) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.onSnapshot = onSnapshot;
    this.handleResize();
    this.bindInput();
  }

  public async load(url = './data/classic_scene.json'): Promise<void> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
    this.sceneData = (await res.json()) as ClassicSceneData;

    const entries = Object.entries(this.sceneData.textures);
    await Promise.all(
      entries.map(
        ([k, src]) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              this.textures.set(k, img);
              resolve();
            };
            img.onerror = () => {
              console.warn('Texture failed:', k, src);
              resolve();
            };
            img.src = src;
          })
      )
    );

    this.reset();
    this.lastRafTime = performance.now();
    this.loop(this.lastRafTime);
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  public handleResize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    this.viewW = Math.max(320, rect ? rect.width : window.innerWidth);
    this.viewH = Math.max(240, rect ? rect.height : window.innerHeight);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.viewW * this.dpr);
    this.canvas.height = Math.round(this.viewH * this.dpr);
    this.canvas.style.width = `${this.viewW}px`;
    this.canvas.style.height = `${this.viewH}px`;
    this.updateCameraTarget(true);
  }

  public start(): void {
    if (!this.sceneData) return;
    if (!this.running) {
      this.running = true;
      this.paused = false;
    } else if (this.paused) {
      this.paused = false;
    }
    this.emitSnapshot(true);
  }

  public togglePlayPause(): void {
    if (!this.running) {
      this.start();
    } else {
      this.paused = !this.paused;
      this.emitSnapshot(true);
    }
  }

  public setSpeed(s: number): void {
    const clamped = Math.max(0.2, Math.min(10, Number.isFinite(s) ? s : 1));
    this.speed = Math.round(clamped * 10) / 10;
    this.emitSnapshot(true);
  }

  public setCameraMode(mode: CameraMode): void {
    this.camMode = mode;
    this.updateCameraTarget(false);
    this.emitSnapshot(true);
  }

  public reset(): void {
    if (!this.sceneData) return;
    this.running = false;
    this.paused = false;
    this.elapsed = 0;
    this.simTime = 0;
    this.simAccum = 0;
    this.winner = null;
    this.sparks = [];
    this.trails.clear();
    this.penByGeom.clear();
    this.triggerCooldown.clear();
    this.pendingVel.clear();
    for (const p of this.sceneData.pens ?? []) {
      this.penByGeom.set(p.geom, p);
    }

    // Auto-reset ALL original Algodoo global variables (incl. manual 4!)
    this.vars = {
      g6: 0,
      g7: 0,
      g8: 0,
      g9: 0,
      g10: 0,
      g11: 0,
      g12: 0,
      g13: 0,
      g14: 0,
      g15: 0,
      g16: 0,
      g17: 0,
      tetris1: 0,
      tetris2: 0,
      red: 0,
      blue: 0,
    };

    installExactRollingResolver();
    this.physics = Matter.Engine.create({
      positionIterations: 8,
      velocityIterations: 6,
      constraintIterations: 2,
    });
    // Match Algodoo's solver thresholds & 2D rolling behavior under PHYS_SCALE = 10:
    // Matter defaults (_restingThresh=2 -> 12 m/s, _restingThreshTangent=2.45 -> 14.7 m/s, _frictionNormalMultiplier=5) kill bounces & stall slopes.
    // Keep _restingThresh=0.22 (~1.3 m/s) so gentle trampolines (3.4 m/s) bounce while tiny ball-ball jitters settle cleanly!
    const resolver = Matter.Resolver as unknown as {
      _restingThresh: number;
      _restingThreshTangent: number;
      _frictionNormalMultiplier: number;
    };
    resolver._restingThresh = 0.22;
    resolver._restingThreshTangent = 0.20;
    resolver._frictionNormalMultiplier = 1;
    this.physics.gravity.x = 0;
    this.physics.gravity.y = GRAVITY_Y;
    this.physics.gravity.scale = 0.001;

    this.entities = [];
    this.byId.clear();
    this.byBodyId.clear();
    this.balls = [];
    this.movers = [];
    this.wrapTriggers = [];
    this.hinges = [];
    this.lasers = [];

    const hingedIds = new Set(this.sceneData.hinges.map((h) => h.g0));

    for (const raw of this.sceneData.entities) {
      const isBall = Boolean(raw.isBall);
      const isHinged = hingedIds.has(raw.id);
      const isKinematic = Boolean(raw.postStep) || isHinged;
      const isConstVel = Boolean(raw.update?.constVel);

      const ent: RuntimeEntity = {
        raw,
        alive: true,
        algPos: [raw.pos[0], raw.pos[1]],
        algAngle: raw.angle,
        algVel: raw.vel ? [raw.vel[0], raw.vel[1]] : [0, 0],
        col: [raw.col[0], raw.col[1], raw.col[2], raw.col[3]],
        body: null,
        centroidOffset: [0, 0],
        ttl: raw.update?.timerGate ? raw.update.timerGate.ttl : (raw.ttl ?? null),
        isBall,
        isKinematic,
        isHinged,
        name: cleanName(raw.texName, raw.id),
        stageIdx: 0,
        eliminated: false,
        stuckTime: 0,
        hitFlash: 0,
      };

      // Only create Matter.js body if cset !== 0 (collidable)
      if (raw.cset !== 0) {
        const isStatic = !isBall && !isConstVel;
        // Hollow multi-ring polygons (gid=53 start ring, gid=54 tetris black ring): build thin ring wall segments
        if (raw.type === 'Polygon' && raw.holes && raw.holes.length > 0) {
          const parts: Matter.Body[] = [];
          const allRings = [raw.verts ?? [], ...raw.holes];
          for (const rg of allRings) {
            const step = Math.max(1, Math.floor(rg.length / 16));
            const pts: [number, number][] = [];
            for (let i = 0; i < rg.length; i += step) pts.push(rg[i]);
            for (let i = 0; i < pts.length; i++) {
              const p1 = pts[i];
              const p2 = pts[(i + 1) % pts.length];
              const mx = (p1[0] + p2[0]) / 2;
              const my = (p1[1] + p2[1]) / 2;
              const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
              if (len < 0.1) continue;
              const segAng = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
              const c = Math.cos(raw.angle);
              const s = Math.sin(raw.angle);
              const wmx = raw.pos[0] + mx * c - my * s;
              const wmy = raw.pos[1] + mx * s + my * c;
              const wp = algToPhys(wmx, wmy);
              parts.push(
                Matter.Bodies.rectangle(wp.x, wp.y, len * PHYS_SCALE, 0.35 * PHYS_SCALE, {
                  isStatic: true,
                  angle: -(raw.angle + segAng),
                  restitution: Math.min(1.0, raw.rest),
                  friction: raw.fric,
                  frictionStatic: raw.fric,
                  slop: 0.01,
                  collisionFilter: { category: raw.cset, mask: raw.cset, group: 0 },
                })
              );
            }
          }
          if (parts.length > 0) {
            const body = Matter.Body.create({
              parts,
              isStatic: true,
              restitution: Math.min(1.0, raw.rest),
              friction: raw.fric,
              frictionStatic: raw.fric,
              collisionFilter: { category: raw.cset, mask: raw.cset, group: 0 },
            });
            ent.body = body;
            this.byBodyId.set(body.id, ent);
            // Register every child sub-part so compound collisions (e.g. id=54 black ring) resolve back to ent!
            for (const pt of body.parts) {
              this.byBodyId.set(pt.id, ent);
            }
            Matter.Composite.add(this.physics.world, body);
          }
        } else {
          const body = this.createBody(ent, isStatic);
          if (body) {
            ent.body = body;
            this.byBodyId.set(body.id, ent);
            for (const pt of body.parts) {
              this.byBodyId.set(pt.id, ent);
            }
            Matter.Composite.add(this.physics.world, body);
            if (raw.vel && (Math.abs(raw.vel[0]) > 1e-4 || Math.abs(raw.vel[1]) > 1e-4) && !isStatic) {
              this.setBodyAlgVel(ent, raw.vel[0], raw.vel[1]);
            }
          }
        }
      }

      this.entities.push(ent);
      if (raw.id !== 0) this.byId.set(raw.id, ent);
      if (isBall) {
        this.balls.push(ent);
        this.trails.set(raw.id, []);
      }
      if (raw.postStep) this.movers.push(ent);
      if (raw.onCollide && (raw.onCollide.tpOtherRel || raw.onCollide.tpOtherAbs || raw.onCollide.incVar === 'tetris1' || raw.onCollide.incVar === 'tetris2')) {
        if ((raw.cset & 768) !== 0 || (raw.cset & 24) !== 0 || raw.cset === 8) {
          this.wrapTriggers.push(ent);
        }
      }
    }

    // Build hinges
    for (const h of this.sceneData.hinges) {
      const ent = this.byId.get(h.g0);
      if (!ent) continue;
      const c = Math.cos(ent.algAngle);
      const s = Math.sin(ent.algAngle);
      const pivX = ent.algPos[0] + h.p0[0] * c - h.p0[1] * s;
      const pivY = ent.algPos[1] + h.p0[0] * s + h.p0[1] * c;
      const hubRadius = ent.raw.bbox ? Math.max(1.5, Math.min(3.2, ent.raw.bbox[2] - h.p0[0])) : 2.7;
      this.hinges.push({
        raw: h,
        ent,
        pivotWorld: [pivX, pivY],
        p0: [h.p0[0], h.p0[1]],
        hubRadius,
        omega: (h.ccw ? 1 : -1) * h.spd,
        baseAngle: ent.algAngle,
        angle: ent.algAngle,
      });
    }

    // Build lasers
    for (const l of this.sceneData.lasers) {
      const anchor = l.geom ? this.byId.get(l.geom) ?? null : null;
      this.lasers.push({
        raw: l,
        anchor,
        alive: true,
        ox: 0,
        oy: 0,
        ex: 0,
        ey: 0,
        dx: Math.cos(l.rot),
        dy: Math.sin(l.rot),
      });
    }
    this.updateLasers(false);

    // Pre-sort draw list by zDepth ascending
    this.drawList = [...this.entities].sort((a, b) => a.raw.z - b.raw.z);

    // Register Matter.js collision events
    Matter.Events.on(this.physics, 'collisionStart', (ev) => {
      for (const pair of ev.pairs) {
        const a = this.byBodyId.get(pair.bodyA.id) ?? this.byBodyId.get(pair.bodyA.parent.id);
        const b = this.byBodyId.get(pair.bodyB.id) ?? this.byBodyId.get(pair.bodyB.parent.id);
        if (!a || !b || !a.alive || !b.alive || a === b) continue;
        this.handleCollisionPair(a, b, pair);
      }
    });
    // Algodoo has collideCallbacksEveryStep = true: also re-trigger bounce pads / super-trampolines if a ball lingers on them
    Matter.Events.on(this.physics, 'collisionActive', (ev) => {
      for (const pair of ev.pairs) {
        const a = this.byBodyId.get(pair.bodyA.id) ?? this.byBodyId.get(pair.bodyA.parent.id);
        const b = this.byBodyId.get(pair.bodyB.id) ?? this.byBodyId.get(pair.bodyB.parent.id);
        if (!a || !b || !a.alive || !b.alive || a === b) continue;
        if (a.isBall && (b.raw.rest > 1.0 || b.raw.onCollide?.setOtherVel || b.raw.onCollide?.randVel || b.raw.id === 105)) {
          const isVert = Math.abs(Math.sin(b.algAngle)) > 0.7;
          if ((isVert ? Math.abs(a.algVel[0]) : Math.abs(a.algVel[1])) < 4.5) this.handleBounceSurface(b, a, pair);
        } else if (b.isBall && (a.raw.rest > 1.0 || a.raw.onCollide?.setOtherVel || a.raw.onCollide?.randVel || a.raw.id === 105)) {
          const isVert = Math.abs(Math.sin(a.algAngle)) > 0.7;
          if ((isVert ? Math.abs(b.algVel[0]) : Math.abs(b.algVel[1])) < 4.5) this.handleBounceSurface(a, b, pair);
        }
      }
    });

    this.updateCameraTarget(true);
    this.emitSnapshot(true);
  }

  private createBody(ent: RuntimeEntity, isStatic: boolean): Matter.Body | null {
    const r = ent.raw;
    const pp = algToPhys(r.pos[0], r.pos[1]);
    const isSensorTrigger =
      r.cset === 4 || r.cset === 8 || r.cset === 24 || r.cset === 256 || r.cset === 512;

    const opts: Matter.IChamferableBodyDefinition = {
      isStatic,
      isSensor: isSensorTrigger && !r.onCollide?.incVar && r.cset !== 4,
      // Use exact Algodoo scene.phn material properties (clamp rest <= 1.0; rest > 1.0 handled by applySuperBounce)
      restitution: Math.min(1.0, r.rest),
      friction: r.fric,
      frictionStatic: r.fric,
      // Match Algodoo Sim.airFrictionLinear = 0.01/s (per 60Hz tick = 0.01 / 60)
      frictionAir: 0.000167,
      density: Math.max(0.0001, r.dens * 0.001),
      slop: 0.002,
      collisionFilter: {
        category: r.cset & 0xffffffff,
        mask: r.cset & 0xffffffff,
        group: 0,
      },
    };
    // Keep cset=4 (red/green floors) solid unless destroyed so balls bounce on them before teleport/trigger
    if (r.cset === 4) {
      opts.isSensor = false;
    }

    if (r.type === 'Circle' && r.r !== undefined) {
      const rPx = r.r * PHYS_SCALE;
      // Use a 128-sided smooth polygon (matches Algodoo's 127-vert polygon balls) + exact 2D disk inertia I = 0.5 * m * r^2
      const b = Matter.Bodies.polygon(pp.x, pp.y, 128, rPx, opts);
      Matter.Body.setInertia(b, 0.5 * b.mass * rPx * rPx);
      Matter.Body.setAngle(b, -r.angle);
      // Tag EVERY Circle (balls AND pegs like 柱子.png / 沙漠柱子.PNG) for exact analytic circle contact normals!
      (b as unknown as { _ballRadiusPx?: number })._ballRadiusPx = rPx;
      return b;
    }
    if (r.type === 'Box' && r.size) {
      const b = Matter.Bodies.rectangle(pp.x, pp.y, r.size[0] * PHYS_SCALE, r.size[1] * PHYS_SCALE, opts);
      Matter.Body.setAngle(b, -r.angle);
      if (r.rest > 1.0) (b as unknown as { _superRest?: number })._superRest = r.rest;
      return b;
    }
    if (r.type === 'Polygon') {
      if (r.isBallPoly && r.r) {
        const rPx = r.r * PHYS_SCALE;
        const b = Matter.Bodies.polygon(pp.x, pp.y, 128, rPx, opts);
        Matter.Body.setInertia(b, 0.5 * b.mass * rPx * rPx);
        Matter.Body.setAngle(b, -r.angle);
        if (ent.isBall) (b as unknown as { _ballRadiusPx?: number })._ballRadiusPx = rPx;
        return b;
      }
      if (r.verts && r.verts.length >= 3) {
        const pVerts = r.verts.map(([vx, vy]) => ({ x: vx * PHYS_SCALE, y: -vy * PHYS_SCALE }));
        let body: Matter.Body | null = null;
        try {
          // minimumArea=25 eliminates 0.05m razor-thin poly-decomp rim slivers around hammer hubs while preserving C-curves (<0.06m error)!
          const res = Matter.Bodies.fromVertices(0, 0, [pVerts], opts, true, 0.01, 25);
          if (res) {
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (const p of pVerts) {
              if (p.x < minX) minX = p.x;
              if (p.x > maxX) maxX = p.x;
              if (p.y < minY) minY = p.y;
              if (p.y > maxY) maxY = p.y;
            }
            // Exact offset from Algodoo local (0,0) to Matter's compound body origin (<0.03m error across all 225 polygons!)
            const ox = ((minX + maxX) / 2 - (res.bounds.min.x + res.bounds.max.x) / 2) / PHYS_SCALE;
            const oy = -(((minY + maxY) / 2 - (res.bounds.min.y + res.bounds.max.y) / 2) / PHYS_SCALE);
            const cos = Math.cos(r.angle);
            const sin = Math.sin(r.angle);
            const worldCx = r.pos[0] + ox * cos - oy * sin;
            const worldCy = r.pos[1] + ox * sin + oy * cos;
            Matter.Body.setPosition(res, algToPhys(worldCx, worldCy));
            Matter.Body.setAngle(res, -r.angle);
            body = res;
            ent.centroidOffset = [ox, oy];
          }
        } catch {
          body = null;
        }
        if (body) return body;
      }
      if (r.bbox) {
        const [minx, miny, maxx, maxy] = r.bbox;
        const ox = (minx + maxx) / 2;
        const oy = (miny + maxy) / 2;
        const cos = Math.cos(r.angle);
        const sin = Math.sin(r.angle);
        const worldCx = r.pos[0] + ox * cos - oy * sin;
        const worldCy = r.pos[1] + ox * sin + oy * cos;
        const wpp = algToPhys(worldCx, worldCy);
        ent.centroidOffset = [ox, oy];
        const b = Matter.Bodies.rectangle(
          wpp.x,
          wpp.y,
          Math.max(0.2, maxx - minx) * PHYS_SCALE,
          Math.max(0.2, maxy - miny) * PHYS_SCALE,
          opts
        );
        Matter.Body.setAngle(b, -r.angle);
        return b;
      }
    }
    return null;
  }

  private setBodyAlgPos(
    ent: RuntimeEntity,
    ax: number,
    ay: number,
    angle = ent.algAngle,
    updateVelocity = false
  ): void {
    ent.algPos[0] = ax;
    ent.algPos[1] = ay;
    ent.algAngle = angle;
    if (!ent.body) return;
    const [ox, oy] = ent.centroidOffset;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const wx = ax + ox * c - oy * s;
    const wy = ay + ox * s + oy * c;
    const bodyApi = Matter.Body as unknown as {
      setPosition: (body: Matter.Body, position: Matter.Vector, updateVelocity?: boolean) => void;
      setAngle: (body: Matter.Body, angle: number, updateVelocity?: boolean) => void;
    };
    bodyApi.setPosition(ent.body, algToPhys(wx, wy), updateVelocity);
    bodyApi.setAngle(ent.body, -angle, updateVelocity);
  }

  private setBodyAlgVel(ent: RuntimeEntity, avx: number, avy: number): void {
    ent.algVel[0] = avx;
    ent.algVel[1] = avy;
    if (!ent.body) return;
    Matter.Body.setVelocity(ent.body, {
      x: (avx * PHYS_SCALE) / 60,
      y: (-avy * PHYS_SCALE) / 60,
    });
  }

  private destroyEntity(ent: RuntimeEntity): void {
    if (!ent.alive) return;
    ent.alive = false;
    if (ent.body) {
      for (const pt of ent.body.parts) {
        this.byBodyId.delete(pt.id);
      }
      Matter.Composite.remove(this.physics.world, ent.body);
      this.byBodyId.delete(ent.body.id);
      ent.body = null;
    }
  }

  private handleCollisionPair(a: RuntimeEntity, b: RuntimeEntity, pair: Matter.Pair): void {
    // Visual hit sparks when a ball strikes a hinged hammer/bar (exact rigid-body impulse is computed by Matter's solver via updateVelocity=true!)
    if ((a.isHinged && b.isBall) || (b.isHinged && a.isBall)) {
      const ball = a.isBall ? a : b;
      const contact = pair.activeContacts?.[0]?.vertex;
      const [cx, cy] = contact ? physToAlg(contact.x, contact.y) : ball.algPos;
      this.spawnSparks(cx, cy, '#ffd166', 4);
    }

    // Super-trampolines (Algodoo restitution > 1.0: Stage 6 pink floor id=504 rest=10, Stage 11 blue pads rest=5, Stage 12 red pads rest=10/3)
    if (a.isBall && b.raw.rest > 1.0) {
      this.applySuperBounce(b, a);
    } else if (b.isBall && a.raw.rest > 1.0) {
      this.applySuperBounce(a, b);
    }

    if (a.raw.id === 105 && b.isBall && b.algPos[1] >= a.algPos[1]) {
      this.queueAlgVel(b, -7, 15);
    } else if (b.raw.id === 105 && a.isBall && a.algPos[1] >= b.algPos[1]) {
      this.queueAlgVel(a, -7, 15);
    }

    if (a.raw.onCollide) this.execOnCollide(a, b, pair);
    if (a.alive && b.alive && b.raw.onCollide) this.execOnCollide(b, a, pair);
  }

  private queueAlgVel(ent: RuntimeEntity, avx: number | null, avy: number | null, addBounceSpread = false): void {
    this.pendingVel.set(ent.raw.id, [avx, avy, addBounceSpread]);
  }

  private applySuperBounce(pad: RuntimeEntity, ball: RuntimeEntity): void {
    const rest = pad.raw.rest;
    if (rest <= 1.0) return;
    const isVertical = Math.abs(Math.sin(pad.algAngle)) > 0.7;
    if (isVertical) {
      // Vertical super-bounce wall (e.g. Stage 11 blue wall id=506 rest=5.0): blast ball horizontally away from wall, keep post-solver vy!
      const dirX = ball.algPos[0] < pad.algPos[0] ? -1 : 1;
      const inVx = Math.abs(ball.algVel[0]);
      const launchVx = dirX * Math.min(34, Math.max(10 + rest * 2.4, inVx * rest * 0.92));
      this.queueAlgVel(ball, launchVx, null);
      this.spawnSparks(ball.algPos[0] - dirX * (ball.raw.r ?? 1), ball.algPos[1], rgbaStr(pad.col, 1), 6);
      return;
    }
    // Horizontal super-trampoline: only boost upward when hitting the top face (never pull balls through the underside!)
    if (ball.algPos[1] < pad.algPos[1]) return;
    const inVy = Math.abs(ball.algVel[1]);
    // Match Algodoo super-restitution upward kick while preserving post-solver spin-to-vx friction (+ slight natural scatter to break periodic ceiling loops!)
    const launchVy = Math.min(36, Math.max(10 + rest * 1.6, inVy * rest * 0.92));
    this.queueAlgVel(ball, null, launchVy, true);
    this.spawnSparks(ball.algPos[0], ball.algPos[1] - (ball.raw.r ?? 1), rgbaStr(pad.col, 1), 6);
  }

  private handleBounceSurface(pad: RuntimeEntity, ball: RuntimeEntity, pair?: Matter.Pair): void {
    if (pad.raw.rest > 1.0) {
      this.applySuperBounce(pad, ball);
    }
    if (pad.raw.id === 105 && ball.algPos[1] >= pad.algPos[1]) {
      this.queueAlgVel(ball, -7, 15);
    }
    if (pad.raw.onCollide) {
      this.execOnCollide(pad, ball, pair);
    }
  }

  private execOnCollide(self: RuntimeEntity, other: RuntimeEntity, pair?: Matter.Pair): void {
    const act = self.raw.onCollide;
    if (!act || !self.alive || !other.alive) return;

    // Debounce per trigger-other pair for incVar & teleports
    const key = `${self.raw.id}:${other.raw.id}`;
    if (act.incVar || act.tpToSelfOffset || act.tpOtherRel || act.tpOtherAbs) {
      const until = this.triggerCooldown.get(key) ?? 0;
      if (this.simTime < until) return;
      this.triggerCooldown.set(key, this.simTime + 0.35);
    }

    if (act.recolorWhite) {
      // Algodoo colorHSVA = [160, 0, 1, 1] -> opaque pure white (blocks start at alpha = 0.0!)
      self.col = [1, 1, 1, 1.0];
    }

    if (act.incVar) {
      const v = act.incVar;
      // Exact == 1 switches (tetris1, tetris2, red, blue) must not overshoot to 2!
      if (v === 'tetris1' || v === 'tetris2' || v === 'red' || v === 'blue') {
        if ((this.vars[v] ?? 0) < 1) {
          this.vars[v] = 1;
          this.spawnSparks(self.algPos[0], self.algPos[1], v === 'red' ? '#ff5555' : '#38d39f', 12);
        }
      } else {
        if (other.isBall && other.eliminated) return;
        const stIdx = parseInt(v.replace('g', ''), 10) - 6; // g6 -> 0, g17 -> 11
        const target = stIdx >= 0 && stIdx < STAGES.length ? STAGES[stIdx].target : Infinity;
        // Guard against simultaneous same-frame finish collisions overshooting the stage pass quota!
        if ((this.vars[v] ?? 0) >= target) return;
        this.vars[v] = (this.vars[v] ?? 0) + 1;
        if (other.isBall && !Number.isNaN(stIdx)) {
          other.stageIdx = Math.max(other.stageIdx, stIdx + 1);
          this.spawnSparks(other.algPos[0], other.algPos[1], '#38d39f', 10);
        }
      }
    }

    if (act.randVel) {
      const r = act.randVel;
      this.queueAlgVel(other, Math.random() * 2 * r - r, Math.random() * 2 * r - r);
    } else if (act.setOtherVel) {
      // Prevent balls that land ON TOP of downward-deflecting ceilings (Stage 11 id=103 & id=608) from getting pinned forever!
      if (self.raw.id === 103 && other.isBall && other.algPos[1] >= self.algPos[1]) {
        this.queueAlgVel(other, 7, 15);
      } else if (self.raw.id === 608 && other.isBall && other.algPos[1] > self.algPos[1] + 1.5) {
        this.queueAlgVel(other, (Math.random() < 0.5 ? -1 : 1) * 6, 10);
      } else {
        const [svx, svy] = act.setOtherVel;
        // Guard against post-solver velocity suction on solid faces (e.g. Stage 7 palm leaves id=535/536 underside):
        // never drive a ball directly INTO a solid surface or pin it upward under an overhanging ceiling/leaf!
        let blockedByNormal = false;
        if (other.isBall && pair && self.body && !self.body.isSensor) {
          const selfIsA = pair.bodyA === self.body || pair.bodyA.parent === self.body;
          const cn = pair.collision.normal; // Matter Y-down, points bodyB -> bodyA
          // Outward unit normal from `self` toward `other` in Algodoo Y-up coordinates
          const outNx = selfIsA ? -cn.x : cn.x;
          const outNy = selfIsA ? cn.y : -cn.y;
          const dotOut = svx * outNx + svy * outNy;
          const isUpwardKicker = svy > 2;
          const isDownwardKicker = svy < -2;
          const ceilingSuction = isUpwardKicker && outNy < -0.25;
          const floorSuction = isDownwardKicker && outNy > 0.25;
          const wallSuction = Math.abs(outNy) <= 0.25 && dotOut < -0.5;
          const generalInward = !isUpwardKicker && !isDownwardKicker && dotOut < -0.5;
          if (ceilingSuction || floorSuction || wallSuction || generalInward) {
            blockedByNormal = true;
          }
        }
        if (!blockedByNormal) {
          this.queueAlgVel(other, svx, svy);
        }
      }
    }

    if (act.tpToSelfOffset) {
      const [ox, oy] = act.tpToSelfOffset;
      const nx = other.isBall ? Math.max(-147, Math.min(-74, self.algPos[0] + ox + (Math.random() - 0.5) * 2)) : self.algPos[0] + ox;
      // For g6..g17 finish strips with big width, keep ball X near its stage landing or clamped inside stage!
      const useX =
        act.incVar && other.isBall
          ? Math.max(-145, Math.min(-76, other.algPos[0] + ox))
          : nx;
      this.setBodyAlgPos(other, useX, self.algPos[1] + oy);
      if (other.isBall) {
        this.trails.set(other.raw.id, []);
        if (!act.randVel && !act.setOtherVel) {
          this.queueAlgVel(other, (Math.random() - 0.5) * 8, 2);
        }
      }
    } else if (act.tpOtherRel) {
      this.setBodyAlgPos(other, other.algPos[0] + act.tpOtherRel[0], other.algPos[1] + act.tpOtherRel[1]);
      if (other.isBall) this.trails.set(other.raw.id, []);
    } else if (act.tpOtherAbs) {
      this.setBodyAlgPos(other, act.tpOtherAbs[0], act.tpOtherAbs[1]);
      if (other.isBall) this.trails.set(other.raw.id, []);
    }

    if (act.nudgeSelf) {
      this.setBodyAlgPos(self, self.algPos[0] + act.nudgeSelf[0], self.algPos[1] + act.nudgeSelf[1]);
    }

    if (act.destroySelf) {
      this.spawnSparks(self.algPos[0], self.algPos[1], rgbaStr(self.col, 1), 6);
      this.destroyEntity(self);
    }
  }

  private stepFixed(): void {
    this.simTime += FIXED_DT;
    // Freeze race timer immediately once a winner finishes or all 12 stages complete
    if (!this.winner && this.getCurrentStageIdx() < STAGES.length) {
      this.elapsed += FIXED_DT;
    }

    // 1. Advance kinematic postStep movers & check wrap triggers
    for (const m of this.movers) {
      if (!m.alive || !m.raw.postStep) continue;
      const ps = m.raw.postStep;
      // Algodoo +0.00275 / +0.002709 cancels 1/60s of gravity; keep pure drift!
      const dy =
        Math.abs(ps.dy - 0.00275) < 0.00025 || Math.abs(ps.dy - 0.002709) < 0.00025 ? 0 : ps.dy;
      const nx = m.algPos[0] + ps.dx;
      const ny = m.algPos[1] + dy;
      this.setBodyAlgPos(m, nx, ny, ps.lockAngle ? 0 : m.algAngle);
      m.algVel = [0, 0];

      // Check overlap against wrap triggers (static-static pairs don't fire in Matter.js)
      const mb = entityWorldBBox(m);
      for (const tr of this.wrapTriggers) {
        if (!tr.alive || tr === m) continue;
        if ((tr.raw.cset & m.raw.cset) === 0) continue;
        if (aabbOverlap(mb, entityWorldBBox(tr))) {
          if (tr.raw.onCollide) this.execOnCollide(tr, m);
        }
      }
    }

    // 2. Advance hinged hammers / bars around real pivot with TRUE kinematic velocity (updateVelocity=true)
    // so Matter's velocity solver computes exact v_surface = v_cm + omega x r (prevents balls getting trapped in hammer necks!)
    for (const h of this.hinges) {
      if (!h.ent.alive) continue;
      h.angle += h.omega * FIXED_DT;
      const c = Math.cos(h.angle);
      const s = Math.sin(h.angle);
      const nx = h.pivotWorld[0] - (h.p0[0] * c - h.p0[1] * s);
      const ny = h.pivotWorld[1] - (h.p0[0] * s + h.p0[1] * c);
      this.setBodyAlgPos(h.ent, nx, ny, h.angle, true);
    }

    // 3. Apply constant velocities (right-side sync indicator circle)
    for (const ent of this.entities) {
      if (!ent.alive || !ent.body || !ent.raw.update?.constVel) continue;
      const [cvx, cvy] = ent.raw.update.constVel;
      this.setBodyAlgVel(ent, cvx, cvy);
    }

    // 4. Step Matter.js physics, then flush post-solver queued velocities (Algodoo applies onCollide vel cleanly!)
    this.pendingVel.clear();
    Matter.Engine.update(this.physics, FIXED_DT_MS);
    if (this.pendingVel.size > 0) {
      for (const [id, [vx, vy, addSpread]] of this.pendingVel.entries()) {
        const ent = this.byId.get(id);
        if (ent && ent.alive && ent.body && !ent.body.isStatic) {
          const curVx = (ent.body.velocity.x * 60) / PHYS_SCALE;
          const curVy = (-ent.body.velocity.y * 60) / PHYS_SCALE;
          let finalVx = vx !== null ? vx : curVx;
          const finalVy = vy !== null ? vy : curVy;
          if (addSpread) {
            // Preserve post-solver spin-to-vx friction and amplify horizontal bounce direction so balls never
            // lock into deterministic ceiling-wall-floor limit cycles (e.g. Stage 11 id=103 -> id=101 -> id=509!)
            if (Math.abs(finalVx) >= 1.5) {
              finalVx = finalVx * (1.55 + Math.random() * 1.25) + (Math.random() - 0.5) * 4;
            } else {
              finalVx = (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 8);
            }
            finalVx = Math.max(-22, Math.min(22, finalVx));
          }
          this.setBodyAlgVel(ent, finalVx, finalVy);
        }
      }
      this.pendingVel.clear();
    }

    // 5. Sync dynamic body positions back to Algodoo coords
    for (const ent of this.entities) {
      if (!ent.alive || !ent.body || ent.body.isStatic) continue;
      const [ox, oy] = ent.centroidOffset;
      const algAng = -ent.body.angle;
      const [wx, wy] = physToAlg(ent.body.position.x, ent.body.position.y);
      const c = Math.cos(algAng);
      const s = Math.sin(algAng);
      ent.algPos[0] = wx - (ox * c - oy * s);
      ent.algPos[1] = wy - (ox * s + oy * c);
      ent.algAngle = algAng;
      ent.algVel[0] = (ent.body.velocity.x * 60) / PHYS_SCALE;
      ent.algVel[1] = (-ent.body.velocity.y * 60) / PHYS_SCALE;
      // Match Algodoo Sim.airFrictionQuadratic = 0.001 & rotFrictionLinear = 0.0314/s
      if (ent.isBall) {
        let spd = Math.hypot(ent.algVel[0], ent.algVel[1]);
        // Cap max ball speed at 48 m/s (0.80 m/tick < min ball radius 0.89m) so high-speed hammer tips never tunnel through walls
        if (spd > 48) {
          const capScale = 48 / spd;
          Matter.Body.setVelocity(ent.body, {
            x: ent.body.velocity.x * capScale,
            y: ent.body.velocity.y * capScale,
          });
          ent.algVel[0] *= capScale;
          ent.algVel[1] *= capScale;
          spd = 48;
        }
        if (spd > 0.05) {
          const qDamp = Math.max(0.8, 1 - 0.001 * spd * FIXED_DT);
          Matter.Body.setVelocity(ent.body, {
            x: ent.body.velocity.x * qDamp,
            y: ent.body.velocity.y * qDamp,
          });
          ent.algVel[0] *= qDamp;
          ent.algVel[1] *= qDamp;
        }
        if (Math.abs(ent.body.angularVelocity) > 1e-4) {
          Matter.Body.setAngularVelocity(ent.body, ent.body.angularVelocity * (1 - 0.0314 * FIXED_DT));
        }
      }
      if (ent.hitFlash > 0) ent.hitFlash = Math.max(0, ent.hitFlash - FIXED_DT * 3);
    }

    // 6. Run entity update rules (killWhen, timerGate & standalone finite timeToLive)
    for (const ent of this.entities) {
      if (!ent.alive) continue;
      const u = ent.raw.update;
      if (!u && ent.ttl !== null) {
        ent.ttl -= FIXED_DT;
        if (ent.ttl <= 0) {
          this.spawnSparks(ent.algPos[0], ent.algPos[1], '#ffd166', 10);
          this.destroyEntity(ent);
        }
        continue;
      }
      if (!u) continue;
      if (u.killWhen) {
        if ((this.vars[u.killWhen.var] ?? 0) >= u.killWhen.val) {
          if (!HIDDEN_RENDER_IDS.has(ent.raw.id)) {
            this.spawnSparks(ent.algPos[0], ent.algPos[1], rgbaStr(ent.col, 1), 6);
          }
          this.destroyEntity(ent);
        }
      } else if (u.timerGate) {
        const tg = u.timerGate;
        if ((this.vars[tg.var] ?? 0) >= tg.val) {
          ent.ttl = (ent.ttl ?? tg.ttl) - FIXED_DT;
          if (ent.ttl <= 0) {
            this.spawnSparks(ent.algPos[0], ent.algPos[1], rgbaStr(ent.col, 1), 8);
            this.destroyEntity(ent);
          }
        } else {
          ent.ttl = tg.ttl;
          this.vars[tg.resetVar] = 0;
        }
      }
    }

    // 7. Update & cast lasers (with shutters & red/blue switches!)
    this.updateLasers(true);

    // 8. Check ball bounds, trails, elimination & winner
    let activeCount = 0;
    let lowestAliveBall: RuntimeEntity | null = null;
    let eliminationHappened = false;
    for (const b of this.balls) {
      if (!b.alive) continue;
      // Safety net only well behind the real physics walls (left wall inner face=-151.76, right wall inner face=-69.45)
      if (b.algPos[0] < -152.5) {
        this.setBodyAlgPos(b, -150.6, b.algPos[1]);
        this.setBodyAlgVel(b, Math.abs(b.algVel[0]) * 0.5, b.algVel[1]);
      } else if (b.algPos[0] > -68.7) {
        this.setBodyAlgPos(b, -70.6, b.algPos[1]);
        this.setBodyAlgVel(b, -Math.abs(b.algVel[0]) * 0.5, b.algVel[1]);
      }

      if (b.algPos[1] < -1270) {
        b.alive = false;
        if (!b.eliminated) {
          b.finalRank = this.balls.filter((x) => !x.eliminated).length;
          b.eliminated = true;
          b.eliminatedAt = this.elapsed;
          eliminationHappened = true;
        }
        if (b.body) {
          Matter.Composite.remove(this.physics.world, b.body);
          this.byBodyId.delete(b.body.id);
          b.body = null;
        }
        continue;
      }

      // Exact Algodoo stage elimination: once a stage's finish quota is full (g6==12..g17==1) and its green finish strip vanishes,
      // any ball still left in that stage can no longer advance and is immediately eliminated (while staying visible on its old stage!).
      if (!b.eliminated && b.stageIdx < STAGES.length) {
        const st = STAGES[b.stageIdx];
        if ((this.vars[st.gVar] ?? 0) >= st.target) {
          b.finalRank = this.balls.filter((x) => !x.eliminated).length;
          b.eliminated = true;
          b.eliminatedAt = this.elapsed;
          this.spawnSparks(b.algPos[0], b.algPos[1], '#ff6b6b', 16);
          eliminationHappened = true;
        }
      }

      // Safety net: if a ball is ever forced inside a hinged hammer/bar hub (e.g. tight squeeze), eject it radially outward immediately!
      for (const h of this.hinges) {
        if (!h.ent.alive) continue;
        const hx = b.algPos[0] - h.pivotWorld[0];
        const hy = b.algPos[1] - h.pivotWorld[1];
        const dist = Math.hypot(hx, hy);
        if (dist < h.hubRadius) {
          const ang = dist > 1e-3 ? Math.atan2(hy, hx) : Math.random() * Math.PI * 2;
          const outDist = h.hubRadius + (b.raw.r ?? 1.0) + 0.18;
          this.setBodyAlgPos(b, h.pivotWorld[0] + Math.cos(ang) * outDist, h.pivotWorld[1] + Math.sin(ang) * outDist);
          this.setBodyAlgVel(b, Math.cos(ang) * 12, Math.sin(ang) * 12);
          break;
        }
      }

      // No automatic phantom hopping on flat ground (matches Algodoo; use manual "防卡解救" button if needed).
      b.stuckTime = 0;

      if (!b.eliminated) {
        activeCount++;
        if (
          !lowestAliveBall ||
          b.stageIdx > lowestAliveBall.stageIdx ||
          (b.stageIdx === lowestAliveBall.stageIdx && b.algPos[1] < lowestAliveBall.algPos[1])
        ) {
          lowestAliveBall = b;
        }
      }

      const tr = this.trails.get(b.raw.id);
      if (tr) {
        const pen = this.penByGeom.get(b.raw.id);
        const maxAge = Math.max(0.25, (pen?.fade ?? 0.3) * 1.15);
        for (let i = tr.length - 1; i >= 0; i--) {
          tr[i].age += FIXED_DT;
          if (tr[i].age > maxAge) tr.splice(i, 1);
        }
        // Attach trail point at Pen relPoint rotated by ball angle (matches Algodoo followGeometry Pen!)
        let tx = b.algPos[0];
        let ty = b.algPos[1];
        if (pen?.rp) {
          const c = Math.cos(b.algAngle);
          const s = Math.sin(b.algAngle);
          tx += pen.rp[0] * c - pen.rp[1] * s;
          ty += pen.rp[0] * s + pen.rp[1] * c;
        }
        tr.push({ x: tx, y: ty, age: 0 });
      }
    }

    // Winner check: reached 恭喜 (stageIdx >= 12) or last ball standing past stage 11
    if (!this.winner) {
      const finisher = this.balls.find((b) => b.alive && !b.eliminated && (b.stageIdx >= 12 || b.algPos[1] < -1200));
      if (finisher) {
        finisher.finalRank = 1;
        this.winner = this.toBallStatus(finisher);
        this.spawnSparks(finisher.algPos[0], finisher.algPos[1], '#ffd166', 40);
        this.emitSnapshot(true);
      } else if (activeCount === 1 && lowestAliveBall && lowestAliveBall.stageIdx >= 11) {
        lowestAliveBall.finalRank = 1;
        this.winner = this.toBallStatus(lowestAliveBall);
        this.emitSnapshot(true);
      } else if (eliminationHappened) {
        this.emitSnapshot(true);
      }
    } else if (eliminationHappened) {
      this.emitSnapshot(true);
    }

    // Decay sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x += s.vx * FIXED_DT;
      s.y += s.vy * FIXED_DT;
      s.vy -= 18 * FIXED_DT;
      s.life -= FIXED_DT;
      if (s.life <= 0) this.sparks.splice(i, 1);
    }
  }

  private updateLasers(applyHit: boolean): void {
    for (const l of this.lasers) {
      if (!l.alive) continue;
      if (l.raw.update?.killWhen) {
        const kw = l.raw.update.killWhen;
        if ((this.vars[kw.var] ?? 0) >= kw.val) {
          l.alive = false;
          continue;
        }
      }
      if (l.anchor) {
        const c = Math.cos(l.anchor.algAngle);
        const s = Math.sin(l.anchor.algAngle);
        l.ox = l.anchor.algPos[0] + l.raw.rp[0] * c - l.raw.rp[1] * s;
        l.oy = l.anchor.algPos[1] + l.raw.rp[0] * s + l.raw.rp[1] * c;
      } else {
        l.ox = l.raw.rp[0];
        l.oy = l.raw.rp[1];
      }
      l.dx = Math.cos(l.raw.rot);
      l.dy = Math.sin(l.raw.rot);

      // Start raycast at the emitting cannon's muzzle center so buried laser origins never hit backing walls/guides (e.g. L07 vs id=616, L08 vs id=636/629!)
      const emitter = this.findEmitterCannon(l);
      let castX = l.ox;
      let castY = l.oy;
      if (emitter) {
        const proj = (emitter.algPos[0] - l.ox) * l.dx + (emitter.algPos[1] - l.oy) * l.dy;
        castX = l.ox + l.dx * Math.max(0, proj);
        castY = l.oy + l.dy * Math.max(0, proj);
      }

      let bestD = Math.min(l.raw.maxD || 95, 95);
      let hitEnt: RuntimeEntity | null = null;
      for (const ent of this.entities) {
        if (!ent.alive || ent.raw.cset === 0) continue;
        // Skip the emitting cannon itself (so beam exits muzzle cleanly), but DO hit target receiver turrets like 右.png!
        if (ent === emitter) continue;
        // Lasers skip pure trigger strips & bumpers; hit walls (1), movers (514), shutters (768), balls (7)
        if ((ent.raw.cset & l.raw.cset) === 0) continue;
        if (ent.raw.cset === 4 || ent.raw.cset === 8 || ent.raw.cset === 24 || ent.raw.cset === 256 || ent.raw.cset === 512) continue;
        if (ent.raw.cset !== 768 && ent.col[3] < 0.15) continue;

        let t: number | null = null;
        if (ent.raw.type === 'Circle' && ent.raw.r !== undefined) {
          t = rayCircleIntersect(castX, castY, l.dx, l.dy, ent.algPos[0], ent.algPos[1], ent.raw.r, bestD);
        } else if (ent.raw.type === 'Box' && ent.raw.size) {
          t = rayBoxIntersect(castX, castY, l.dx, l.dy, ent.algPos[0], ent.algPos[1], ent.algAngle, ent.raw.size[0], ent.raw.size[1], bestD);
        } else if (ent.raw.type === 'Polygon') {
          if (ent.raw.isBallPoly && ent.raw.r) {
            t = rayCircleIntersect(castX, castY, l.dx, l.dy, ent.algPos[0], ent.algPos[1], ent.raw.r, bestD);
          } else if (ent.raw.verts && ent.raw.verts.length >= 3) {
            t = rayPolyIntersect(castX, castY, l.dx, l.dy, ent.algPos[0], ent.algPos[1], ent.algAngle, ent.raw.verts, bestD);
          }
        }
        // Let laser exit cleanly if castX still slightly clips the outer frame wall (2408697/2324111)
        if (t !== null && t < 3 && (ent.raw.id === 2408697 || ent.raw.id === 2324111)) continue;
        if (t !== null && t < bestD && t > 0.05) {
          bestD = t;
          hitEnt = ent;
        }
      }
      l.ex = castX + l.dx * bestD;
      l.ey = castY + l.dy * bestD;

      if (applyHit && hitEnt && hitEnt.isBall) {
        const key = `laser:${hitEnt.raw.id}`;
        const until = this.triggerCooldown.get(key) ?? 0;
        if (this.simTime >= until) {
          this.triggerCooldown.set(key, this.simTime + 0.25);
          // Original Algodoo ball.onHitByLaser semantics + safe obstacle check (prevents teleporting inside hammer hubs like Stage 6 L10 -> id=353/355/357!)
          const rawNx = Math.max(-148, Math.min(-73, hitEnt.algPos[0] + Math.random()));
          const rawNy = Math.min(STAGES[Math.min(hitEnt.stageIdx, STAGES.length - 1)].yTop + 2, hitEnt.algPos[1] + 10);
          const [nx, ny] = this.findSafeTeleportPos(hitEnt, rawNx, rawNy);
          this.setBodyAlgPos(hitEnt, nx, ny);
          this.trails.set(hitEnt.raw.id, []);
          this.setBodyAlgVel(hitEnt, Math.random() * 30 - 15, Math.random() * 30 - 15);
          hitEnt.hitFlash = 1;
          this.spawnSparks(l.ex, l.ey, rgbaStr([l.raw.col[0], l.raw.col[1], l.raw.col[2], 1], 1), 12);
        }
      }
    }
  }

  /** Ensure laser-teleported balls never spawn embedded inside solid static obstacles or rotating hammer hubs. */
  private findSafeTeleportPos(ball: RuntimeEntity, targetX: number, targetY: number): [number, number] {
    if (!ball.body) return [targetX, targetY];
    const st = STAGES[Math.min(ball.stageIdx, STAGES.length - 1)];
    const ballR = ball.raw.r ?? 1.0;
    const solidBodies: Matter.Body[] = [];
    for (const ent of this.entities) {
      if (!ent.alive || !ent.body || ent.isBall || ent.body.isSensor) continue;
      if ((ent.raw.cset & ball.raw.cset) === 0) continue;
      if (Math.abs(ent.algPos[1] - targetY) > 28) continue;
      solidBodies.push(ent.body);
    }

    const isClear = (ax: number, ay: number): boolean => {
      for (const h of this.hinges) {
        if (!h.ent.alive) continue;
        if (Math.hypot(ax - h.pivotWorld[0], ay - h.pivotWorld[1]) < h.hubRadius + ballR + 0.25) return false;
      }
      const p = algToPhys(ax, ay);
      const probe = Matter.Bodies.circle(p.x, p.y, ballR * PHYS_SCALE * 0.92);
      return Matter.Query.collides(probe, solidBodies).length === 0;
    };

    if (isClear(targetX, targetY)) return [targetX, targetY];

    for (const rad of [2.0, 3.6, 5.2, 7.0]) {
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2;
        const cx = Math.max(-149, Math.min(-72, targetX + Math.cos(ang) * rad));
        const cy = Math.max(st.yBot + 2, Math.min(st.yTop + 2, targetY + Math.sin(ang) * rad));
        if (isClear(cx, cy)) return [cx, cy];
      }
    }
    return [targetX, targetY];
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 14;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd + 3,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        color,
      });
    }
  }

  private getCurrentStageIdx(): number {
    // Match Algodoo's tracked sync-chute gates (g6==12, g7==11, ..., g17==1):
    // Stay on stage i until all required passers finish (only 1 eliminated ball left), then advance to stage i + 1!
    for (let i = 0; i < STAGES.length; i++) {
      if ((this.vars[STAGES[i].gVar] ?? 0) < STAGES[i].target) {
        return i;
      }
    }
    return STAGES.length;
  }

  private updateCameraTarget(snapImmediate: boolean): void {
    const isDesktop = this.viewW >= 1024;
    const isCompact = this.viewW <= 640;
    const isShortLandscape = this.viewH <= 500 && this.viewW > this.viewH;

    // Always center the 12-stage tower dead-center in the viewport!
    // On desktop (>=1024px), reserve symmetric clearance for the 176px right rank-panel so it never covers the tower.
    const sideReserve = isDesktop ? 404 : isCompact ? 10 : 24;
    const topInset = isShortLandscape ? 46 : isCompact ? 50 : 62;
    const bottomInset = isShortLandscape ? 54 : this.viewW <= 768 ? 102 : 74;
    const availW = Math.max(240, this.viewW - sideReserve);
    const availH = Math.max(180, this.viewH - topInset - bottomInset);

    if (this.camMode === 'follow') {
      const stIdx = this.getCurrentStageIdx();
      const targetY = stIdx >= 12 ? CONGRATS_Y : STAGES[stIdx].yCenter;
      const worldW = isDesktop ? 102 : isCompact ? 86 : 96;
      const fitW = availW / worldW;
      const fitH = availH / 67;
      this.targetCamZoom = Math.max(2.0, Math.min(14.0, Math.min(fitW, fitH)));
      this.targetCamX = STAGE_CENTER_X;
      // Vertically center the stage in the open region between top HUD and bottom HUD
      this.targetCamY = targetY + (topInset - bottomInset) / (2 * this.targetCamZoom);
    } else if (this.camMode === 'overview') {
      // Fit all 12 stages + congrats (-360 .. -1265 = 905m) dead-center
      const fitH = availH / 920;
      const fitW = availW / 108;
      this.targetCamZoom = Math.max(0.4, Math.min(fitH, fitW));
      this.targetCamX = STAGE_CENTER_X;
      this.targetCamY = -812 + (topInset - bottomInset) / (2 * this.targetCamZoom);
    }
    if (snapImmediate) {
      this.camX = this.targetCamX;
      this.camY = this.targetCamY;
      this.camZoom = this.targetCamZoom;
    }
  }

  private loop = (now: number): void => {
    const rawDt = Math.min(0.05, Math.max(0, (now - this.lastRafTime) / 1000));
    this.lastRafTime = now;

    if (this.running && !this.paused) {
      this.simAccum += rawDt * this.speed;
      const maxSteps = Math.max(12, Math.ceil(this.speed * 2.5));
      let steps = 0;
      while (this.simAccum >= FIXED_DT && steps < maxSteps) {
        this.stepFixed();
        this.simAccum -= FIXED_DT;
        steps++;
      }
      if (steps >= maxSteps) this.simAccum = 0;
    }

    if (this.camMode !== 'free') {
      this.updateCameraTarget(false);
      const lerp = 1 - Math.exp(-rawDt * 6);
      this.camX += (this.targetCamX - this.camX) * lerp;
      this.camY += (this.targetCamY - this.camY) * lerp;
      this.camZoom += (this.targetCamZoom - this.camZoom) * lerp;
    }

    this.render();

    if (now - this.lastSnapTime > 120) {
      this.emitSnapshot(false);
      this.lastSnapTime = now;
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private render(): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Exact Algodoo background grey (matches thumb.png!)
    ctx.fillStyle = '#707070';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // Transform Algodoo Y-up world -> Canvas Y-down screen
    ctx.save();
    ctx.translate(this.viewW / 2, this.viewH / 2);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, this.camY); // because screen y = (camY - algY) * zoom

    // Draw entities in exact Algodoo zDepth order, with real colored Pen ribbon trails right behind the balls!
    let trailsDrawn = false;
    for (const ent of this.drawList) {
      if (!ent.alive) continue;
      if (!trailsDrawn && ent.raw.z >= 19) {
        this.drawBallTrails(ctx);
        trailsDrawn = true;
      }
      this.drawEntity(ctx, ent);
    }
    if (!trailsDrawn) this.drawBallTrails(ctx);

    // Draw lasers with authentic glowing Algodoo beam, then redraw emitting cannons on top so beams emerge from muzzles!
    const emitterCannons = new Set<RuntimeEntity>();
    for (const l of this.lasers) {
      if (!l.alive) continue;
      const em = this.drawLaser(ctx, l);
      if (em) emitterCannons.add(em);
    }
    for (const em of emitterCannons) {
      if (em.alive) this.drawEntity(ctx, em);
    }

    // Draw sparks
    for (const s of this.sparks) {
      const a = Math.max(0, s.life / s.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, -s.y, 0.28 + a * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    // Draw timerGate countdown badges in crisp screen-space above all entities so higher-z floors/bars never clip them
    this.drawTimerCountdowns(ctx);
  }

  /** Draw high-contrast top-layer countdown badges for active timerGate lids in screen space. */
  private drawTimerCountdowns(ctx: CanvasRenderingContext2D): void {
    if (this.camZoom <= 2.2) return;
    const fontPx = Math.max(12, Math.min(20, Math.round(this.camZoom * 1.55)));
    ctx.save();
    ctx.font = `700 ${fontPx}px ui-monospace, Consolas, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const ent of this.entities) {
      if (!ent.alive || ent.ttl === null) continue;
      const tg = ent.raw.update?.timerGate;
      if (!tg || (this.vars[tg.var] ?? 0) < tg.val) continue;

      const sx = this.viewW / 2 + (ent.algPos[0] - this.camX) * this.camZoom;
      const sy = this.viewH / 2 + (this.camY - ent.algPos[1]) * this.camZoom;
      if (sx < -80 || sx > this.viewW + 80 || sy < -40 || sy > this.viewH + 40) continue;

      const label = `${Math.max(0, ent.ttl).toFixed(1)}s`;
      const tw = ctx.measureText(label).width;
      const padX = Math.round(fontPx * 0.55);
      const pw = Math.ceil(tw + padX * 2);
      const ph = Math.round(fontPx * 1.42);
      const x = Math.round(sx - pw / 2);
      const y = Math.round(sy - ph / 2);
      const rad = ph / 2;

      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.arcTo(x + pw, y, x + pw, y + ph, rad);
      ctx.arcTo(x + pw, y + ph, x, y + ph, rad);
      ctx.arcTo(x, y + ph, x, y, rad);
      ctx.arcTo(x, y, x + pw, y, rad);
      ctx.closePath();

      ctx.fillStyle = 'rgba(15, 18, 28, 0.86)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, Math.round(sx), Math.round(sy) + 0.5);
    }

    ctx.restore();
  }

  /** Draw authentic Algodoo Pen ribbon trails using each ball's exact color, size & fadeTime from scene.phn */
  private drawBallTrails(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const b of this.balls) {
      if (!b.alive) continue;
      const tr = this.trails.get(b.raw.id);
      if (!tr || tr.length < 2) continue;
      const pen = this.penByGeom.get(b.raw.id);
      const col = pen?.col ?? [1, 1, 1, 1];
      const R = Math.round(col[0] * 255);
      const G = Math.round(col[1] * 255);
      const B = Math.round(col[2] * 255);
      const baseA = col[3] ?? 1;
      const maxAge = Math.max(0.25, (pen?.fade ?? 0.3) * 1.15);
      const maxW = Math.min((b.raw.r ?? 1.0) * 1.65, (pen?.sz ?? 1.5) * 0.98);

      for (let i = 0; i < tr.length - 1; i++) {
        const p0 = tr[i];
        const p1 = tr[i + 1];
        if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 8) continue;
        const life = Math.max(0, 1 - p1.age / maxAge);
        if (life <= 0.01) continue;
        const alpha = baseA * life * 0.88;
        ctx.strokeStyle = `rgba(${R},${G},${B},${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.08, maxW * life);
        ctx.beginPath();
        ctx.moveTo(p0.x, -p0.y);
        ctx.lineTo(p1.x, -p1.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawEntity(ctx: CanvasRenderingContext2D, ent: RuntimeEntity): void {
    const r = ent.raw;
    if (HIDDEN_RENDER_IDS.has(r.id)) return;
    const isInvisibleBox = ent.col[3] < 0.01 && !r.tex;

    if (isInvisibleBox) {
      return;
    }

    ctx.save();
    ctx.translate(ent.algPos[0], -ent.algPos[1]);
    ctx.rotate(-ent.algAngle);

    // Draw shape fill / texture
    ctx.beginPath();
    this.traceEntityPath(ctx, r);

    const img = r.tex ? this.textures.get(r.tex) : undefined;
    const fillRule = r.holes && r.holes.length > 0 ? 'evenodd' : 'nonzero';
    if (img && img.naturalWidth > 0 && r.tm) {
      ctx.save();
      ctx.clip(fillRule);
      if (ent.col[3] < 0.99) ctx.globalAlpha = ent.col[3];
      this.drawTexturedWithAlgodooMatrix(ctx, img, r.tm, r);
      ctx.restore();
    } else {
      ctx.fillStyle = rgbaStr(ent.col, 1);
      ctx.fill(fillRule);
    }

    if (ent.hitFlash > 0.05) {
      ctx.fillStyle = `rgba(255,255,255,${(ent.hitFlash * 0.6).toFixed(3)})`;
      ctx.fill();
    }

    if (r.border && r.bcol) {
      ctx.strokeStyle = rgbaStr(r.bcol, 1);
      ctx.lineWidth = Math.max(0.08, 1.2 / this.camZoom);
      ctx.stroke();
    }

    ctx.restore();

    // Subtle crisp name badge on hovered/close balls
    if (ent.isBall && this.camZoom >= 12) {
      ctx.save();
      ctx.font = 'bold 0.7px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillText(ent.name, ent.algPos[0], -ent.algPos[1] - (r.r ?? 1) - 0.55);
      ctx.fillStyle = '#fff';
      ctx.fillText(ent.name, ent.algPos[0], -ent.algPos[1] - (r.r ?? 1) - 0.6);
      ctx.restore();
    }
  }

  private traceEntityPath(ctx: CanvasRenderingContext2D, r: RawEntity): void {
    if (r.type === 'Circle' && r.r !== undefined) {
      ctx.arc(0, 0, r.r, 0, Math.PI * 2);
    } else if (r.type === 'Box' && r.size) {
      const [w, h] = r.size;
      ctx.rect(-w / 2, -h / 2, w, h);
    } else if (r.type === 'Polygon') {
      if (r.verts && r.verts.length >= 3) {
        ctx.moveTo(r.verts[0][0], -r.verts[0][1]);
        for (let i = 1; i < r.verts.length; i++) {
          ctx.lineTo(r.verts[i][0], -r.verts[i][1]);
        }
        ctx.closePath();
        if (r.holes) {
          for (const h of r.holes) {
            if (h.length < 3) continue;
            ctx.moveTo(h[0][0], -h[0][1]);
            for (let i = 1; i < h.length; i++) {
              ctx.lineTo(h[i][0], -h[i][1]);
            }
            ctx.closePath();
          }
        }
      } else if (r.r) {
        ctx.arc(0, 0, r.r, 0, Math.PI * 2);
      }
    }
  }

  /**
   * Exact Algodoo textureMatrix affine transform (OpenGL v=0 bottom -> Canvas py=0 top):
   * u = m0*lx + m1*ly + m2
   * v = m3*lx + m4*ly + m5
   * With Canvas local (cx, cy) = (lx, -ly):
   * px = (m0*cx - m1*cy + m2) * imgW
   * py = (-m3*cx + m4*cy + (1 - m5)) * imgH
   * We invert this 2x3 matrix so ctx.drawImage(img, 0, 0, imgW, imgH) maps pixel-for-pixel!
   */
  private drawTexturedWithAlgodooMatrix(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    tm: [number, number, number, number, number, number, number, number, number],
    _r: RawEntity
  ): void {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const a = tm[0] * iw;
    const b = -tm[1] * iw;
    const tx = tm[2] * iw;
    const c = -tm[3] * ih;
    const d = tm[4] * ih;
    const ty = (1 - tm[5]) * ih;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-12) return;

    const invDet = 1 / det;
    const m00 = d * invDet;
    const m01 = -b * invDet;
    const m10 = -c * invDet;
    const m11 = a * invDet;
    const m02 = -(m00 * tx + m01 * ty);
    const m12 = -(m10 * tx + m11 * ty);

    // Canvas transform(a, b, c, d, e, f): x' = a*x + c*y + e, y' = b*x + d*y + f
    ctx.transform(m00, m10, m01, m11, m02, m12);
    ctx.drawImage(img, 0, 0, iw, ih);
  }

  private isCannonEntity(ent: RuntimeEntity): boolean {
    const tn = ent.raw.texName ?? '';
    // Only emitting cannons (NOT 右.png receiver turrets, so beams stop cleanly on 右.png!)
    return tn.includes('炮') || tn === '左.png';
  }

  private findEmitterCannon(l: RuntimeLaser): RuntimeEntity | null {
    let best: RuntimeEntity | null = null;
    let bestDist = Infinity;
    for (const ent of this.entities) {
      if (!ent.alive || !this.isCannonEntity(ent)) continue;
      const rx = ent.algPos[0] - l.ox;
      const ry = ent.algPos[1] - l.oy;
      const proj = rx * l.dx + ry * l.dy;
      const perp = Math.abs(-rx * l.dy + ry * l.dx);
      if (proj >= -1 && proj <= 10.5 && perp <= 2.5) {
        if (proj < bestDist) {
          bestDist = proj;
          best = ent;
        }
      }
    }
    return best;
  }

  private drawLaser(ctx: CanvasRenderingContext2D, l: RuntimeLaser): RuntimeEntity | null {
    const [r, g, b] = l.raw.col;
    const R = Math.round(r * 255);
    const G = Math.round(g * 255);
    const B = Math.round(b * 255);

    const emitter = this.findEmitterCannon(l);
    // Start cleanly at the emitting cannon's center (never poking out the back/chamfered corners!)
    let sx = l.ox;
    let sy = l.oy;
    if (emitter) {
      const proj = (emitter.algPos[0] - l.ox) * l.dx + (emitter.algPos[1] - l.oy) * l.dy;
      sx = l.ox + l.dx * Math.max(0, proj);
      sy = l.oy + l.dy * Math.max(0, proj);
    } else if (l.dx > 0.5 && sx < -151.75 && l.ex > -151.75) {
      sx = -151.75;
    } else if (l.dx < -0.5 && sx > -69.45 && l.ex < -69.45) {
      sx = -69.45;
    }

    // If blocked by the pulsing shutter (cset=768) right inside/in front of the emitter muzzle, the laser is OFF!
    const beamLen = (l.ex - sx) * l.dx + (l.ey - sy) * l.dy;
    if (beamLen < 2.6 || (l.dx > 0.5 && l.ex <= -151.7) || (l.dx < -0.5 && l.ex >= -69.5)) {
      return emitter;
    }

    // Match Algodoo LaserPen.size visually (sz=20 -> ~3.2m wide beam matching cannon barrel; sz=10 -> ~1.6m)
    const beamW = Math.max(0.8, (l.raw.sz || 20) * 0.16);

    ctx.save();
    ctx.lineCap = 'butt';
    // Use normal blending so beams stay vivid on both dark (幻想/火山/科技) and light (沙漠/电子迷宫) BGs
    const layers: [number, number, string][] = [
      [beamW * 1.25, 0.18, `rgb(${R},${G},${B})`],
      [beamW * 0.90, 0.34, `rgb(${R},${G},${B})`],
      [beamW * 0.62, 0.62, `rgb(${R},${G},${B})`],
      [beamW * 0.38, 0.88, `rgb(${R},${G},${B})`],
      [beamW * 0.18, 0.95, 'rgb(255,255,255)'],
    ];
    for (const [lw, alpha, col] of layers) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(sx, -sy);
      ctx.lineTo(l.ex, -l.ey);
      ctx.stroke();
    }

    // Soft glowing impact flare scaled to beam width (matches Algodoo additive hit spot)
    const flareR = beamW * 0.9;
    const grad = ctx.createRadialGradient(l.ex, -l.ey, 0, l.ex, -l.ey, flareR);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.28, `rgba(${R},${G},${B},0.8)`);
    grad.addColorStop(1, `rgba(${R},${G},${B},0)`);
    ctx.globalAlpha = 1;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(l.ex, -l.ey, flareR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    return emitter;
  }

  private toBallStatus(b: RuntimeEntity): BallStatus {
    const stIdx = Math.min(b.stageIdx, STAGES.length);
    const texUrl =
      b.raw.tex && this.sceneData
        ? (this.sceneData.avatars?.[b.raw.tex] ?? this.sceneData.textures[b.raw.tex])
        : '';
    return {
      id: b.raw.id,
      name: b.name,
      texUrl,
      alive: b.alive && !b.eliminated,
      stageIndex: b.stageIdx,
      stageName: stIdx >= STAGES.length ? '通关' : STAGES[stIdx].name,
      y: b.algPos[1],
      eliminatedAt: b.eliminatedAt,
      finalRank: b.finalRank,
    };
  }

  private emitSnapshot(_force: boolean): void {
    const stIdx = this.getCurrentStageIdx();
    const sorted = this.balls
      .map((b) => this.toBallStatus(b))
      .sort((a, b) => {
        if (a.alive !== b.alive) return a.alive ? -1 : 1;
        if (a.alive) {
          if (a.stageIndex !== b.stageIndex) return b.stageIndex - a.stageIndex;
          return a.y - b.y; // lower algY = further down!
        }
        return (a.finalRank ?? 99) - (b.finalRank ?? 99) || (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0);
      });

    this.onSnapshot({
      running: this.running,
      paused: this.paused,
      elapsed: this.elapsed,
      speed: this.speed,
      currentStageIdx: stIdx,
      currentStageName: stIdx >= STAGES.length ? '恭喜通关' : STAGES[stIdx].name,
      aliveCount: this.balls.filter((b) => b.alive && !b.eliminated).length,
      totalCount: this.balls.length,
      vars: { ...this.vars },
      balls: sorted,
      winner: this.winner,
      cameraMode: this.camMode,
    });
  }

  private bindInput(): void {
    const initPinch = () => {
      const pts = Array.from(this.activePointers.values());
      if (pts.length < 2) return;
      this.pinchLastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.pinchLastMidX = (pts[0].x + pts[1].x) / 2;
      this.pinchLastMidY = (pts[0].y + pts[1].y) / 2;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer cannot be captured
      }
      if (this.activePointers.size === 1) {
        this.dragMoved = false;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.dragLastX = e.clientX;
        this.dragLastY = e.clientY;
      } else if (this.activePointers.size === 2) {
        initPinch();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 1) {
        if (!this.dragMoved && Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) < 4) {
          return;
        }
        this.dragMoved = true;
        const dx = e.clientX - this.dragLastX;
        const dy = e.clientY - this.dragLastY;
        this.dragLastX = e.clientX;
        this.dragLastY = e.clientY;
        if (this.camMode !== 'free') {
          this.camMode = 'free';
          this.emitSnapshot(true);
        }
        this.camX -= dx / this.camZoom;
        this.camY += dy / this.camZoom; // Algodoo Y-up
      } else if (this.activePointers.size >= 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        if (this.pinchLastDist > 8 && dist > 8) {
          if (this.camMode !== 'free') {
            this.camMode = 'free';
            this.emitSnapshot(true);
          }
          const dx = midX - this.pinchLastMidX;
          const dy = midY - this.pinchLastMidY;
          this.camX -= dx / this.camZoom;
          this.camY += dy / this.camZoom;
          this.camZoom = Math.max(0.4, Math.min(28, this.camZoom * (dist / this.pinchLastDist)));
        }
        this.pinchLastDist = dist;
        this.pinchLastMidX = midX;
        this.pinchLastMidY = midY;
      }
    });

    const endPointer = (e: PointerEvent) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 1) {
        const [rem] = this.activePointers.values();
        this.dragMoved = true;
        this.dragLastX = rem.x;
        this.dragLastY = rem.y;
      } else if (this.activePointers.size >= 2) {
        initPinch();
      }
    };
    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
        if (this.camMode !== 'free') {
          this.camMode = 'free';
          this.emitSnapshot(true);
        }
        this.camZoom = Math.max(0.4, Math.min(28, this.camZoom * factor));
      },
      { passive: false }
    );
  }
}
