export type EntityType = 'Box' | 'Circle' | 'Polygon';

export interface OnCollideAction {
  destroySelf?: boolean;
  recolorWhite?: boolean;
  incVar?: string;
  randVel?: number;
  setOtherVel?: [number, number];
  tpOtherRel?: [number, number];
  tpToSelfOffset?: [number, number];
  tpOtherAbs?: [number, number];
  nudgeSelf?: [number, number];
}

export interface PostStepAction {
  dx: number;
  dy: number;
  lockAngle?: boolean;
}

export interface UpdateAction {
  constVel?: [number, number];
  timerGate?: {
    var: string;
    val: number;
    ttl: number;
    resetVar: string;
  };
  killWhen?: {
    var: string;
    val: number;
  };
}

export interface RawEntity {
  id: number;
  type: EntityType;
  body: number;
  pos: [number, number];
  angle: number;
  z: number;
  cset: number;
  col: [number, number, number, number];
  rest: number;
  fric: number;
  dens: number;
  vel?: [number, number];
  angvel?: number;
  tex?: string;
  texName?: string;
  tm?: [number, number, number, number, number, number, number, number, number];
  clamp?: [boolean, boolean];
  size?: [number, number];
  r?: number;
  bbox?: [number, number, number, number];
  verts?: [number, number][];
  holes?: [number, number][][];
  isBallPoly?: boolean;
  isBall?: boolean;
  text?: string;
  dynVar?: string;
  tscale?: number;
  tcol?: [number, number, number, number];
  onCollide?: OnCollideAction;
  postStep?: PostStepAction;
  update?: UpdateAction;
  ttl?: number;
  border?: boolean;
  bcol?: [number, number, number, number];
}

export interface RawHinge {
  g0: number;
  g1: number;
  p0: [number, number];
  spd: number;
  ccw: boolean;
}

export interface RawLaser {
  geom: number;
  rp: [number, number];
  rot: number;
  col: [number, number, number, number];
  maxD: number;
  cset: number;
  sz: number;
  update: UpdateAction | null;
}

export interface RawPen {
  geom: number;
  rp: [number, number];
  sz: number;
  fade: number;
  col: [number, number, number, number];
}

export interface ClassicSceneData {
  title: string;
  textures: Record<string, string>;
  avatars?: Record<string, string>;
  texSizes: Record<string, [number, number]>;
  entities: RawEntity[];
  hinges: RawHinge[];
  lasers: RawLaser[];
  pens?: RawPen[];
}

export type CameraMode = 'follow' | 'overview' | 'free';

export interface BallStatus {
  id: number;
  name: string;
  texUrl: string;
  alive: boolean;
  stageIndex: number; // 0..11, 12 = finished
  stageName: string;
  y: number;
  eliminatedAt?: number;
  finalRank?: number;
}

export interface EngineSnapshot {
  running: boolean;
  paused: boolean;
  elapsed: number;
  speed: number;
  currentStageIdx: number;
  currentStageName: string;
  aliveCount: number;
  totalCount: number;
  vars: Record<string, number>;
  balls: BallStatus[];
  winner: BallStatus | null;
  cameraMode: CameraMode;
}
