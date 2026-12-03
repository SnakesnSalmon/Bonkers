/**
 * Canvas 2D renderer: clean vector style (solid shapes, subtle outlines).
 *
 * Wrap-around: the world is a cylinder STAGE_WIDTH wide, so every platform,
 * label and the ball are drawn at each horizontal copy (offset k * W) that
 * overlaps the view. There is no visible seam.
 *
 * The world is drawn with y up (physics coordinates); the canvas transform
 * flips it. Text is drawn in screen space so it stays crisp and upright.
 */
import { CONFIG as C } from '../config.js';
import { Rng } from '../core/rng.js';
import { wrapDelta, wrapX } from '../core/wrap.js';
import { Camera } from './camera.js';
import { BackgroundColors } from './background.js';
import { buildShatter, drawShatter, drawDeathFlash } from './effects.js';
import { dangerLevel, desaturate } from './danger.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    // Opaque: every frame repaints the whole background, and an opaque canvas
    // is cheaper for the browser to composite (no blending with the page).
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.lastRespawnId = -1;
    this.bgColors = new BackgroundColors();
    this.paths = new WeakMap(); // platform -> { fill: Path2D, top: Path2D }
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /**
   * Map view only: move the view by (dx, dy) world units, detached from the
   * ball, wrapping horizontally and staying within the level's height.
   * Leaving map view snaps back to the ball.
   */
  panMap(dx, dy, level) {
    if (!this.mapView) return;
    const from = this.mapPan ?? { x: this.camera.x, y: this.camera.y };
    const y = Math.min(level.topY + 10, Math.max(level.bottomY - 10, from.y + dy));
    this.mapPan = { x: wrapX(from.x + dx), y };
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.background = null; // rebuilt lazily for the new size
  }

  /**
   * @param {import('../core/game.js').Game} game
   * @param {number} alpha  interpolation factor between the last two physics ticks
   * @param {number} frameDt real seconds since the previous frame
   */
  /**
   * @param {{ghosts?: {x:number, y:number, a:number, color:string, name:string, dead:boolean}[],
   *          follow?: {x:number, y:number}|null}} [extras]  party: other players' ghosts, and
   *          whom the camera follows while spectating
   */
  render(game, alpha, frameDt, extras = {}) {
    const { ctx, camera } = this;
    const player = game.player;
    // Without wrap-around (a level rule) there are no wrapped copies: a huge
    // "width" makes every copy loop below draw only the real one (k = 0).
    const W = C.world.WRAP_AROUND ? C.world.STAGE_WIDTH : 1e9;

    // Interpolated ball pose (smooth on any display refresh rate).
    const p = player.position;
    const bx = player.prevX + (p.x - player.prevX) * alpha;
    const by = player.prevY + (p.y - player.prevY) * alpha;
    const ba = player.prevAngle + (player.angle - player.prevAngle) * alpha;

    if (extras.follow) {
      camera.update(extras.follow.x, extras.follow.y, 0, frameDt); // spectating someone
    } else if (player.respawnId !== this.lastRespawnId) {
      camera.snap(bx, by);
      this.lastRespawnId = player.respawnId;
    } else {
      // While dead the (frozen) ball keeps its last velocity; don't look ahead with it.
      camera.update(bx, by, player.dead ? 0 : player.velocity.y, frameDt);
    }
    // Seconds since death, interpolated like the ball (0 on the first frame).
    const deathT = player.dead
      ? Math.max(0, (game.tickCount - game.deathTick - 1 + alpha) * C.world.FIXED_TIMESTEP)
      : 0;

    // Fall danger drains the scene's colors (quantized so colors are cached).
    this.grey = Math.round(dangerLevel(player) * 50) / 50;
    const col = (c) => desaturate(c, this.grey);
    this.col = col;

    const ppu = camera.pixelsPerUnit(this.width, this.height, this.mapView);
    this.ppu = ppu;
    // View center: the follow camera, or wherever the map view was panned to.
    if (!this.mapView) this.mapPan = null;
    let eye = this.mapView && this.mapPan ? this.mapPan : camera;
    // Camera shake (hard landings, deaths): a decaying wobble.
    this.shake = Math.max(0, (this.shake ?? 0) - frameDt / Math.max(0.01, C.render.CAMERA_SHAKE_TIME));
    if (this.shake > 0 && !this.mapView) {
      const a = this.shake * this.shake * C.render.CAMERA_SHAKE_MAX;
      this.shakeT = (this.shakeT ?? 0) + frameDt;
      eye = { x: eye.x + a * Math.sin(this.shakeT * 61), y: eye.y + a * Math.cos(this.shakeT * 47) };
    }
    this.eye = eye;
    const halfW = this.width / 2 / ppu;
    const halfH = this.height / 2 / ppu;
    const view = {
      left: eye.x - halfW,
      right: eye.x + halfW,
      bottom: eye.y - halfH,
      top: eye.y + halfH,
    };

    // Background (screen space).
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Depth on screen (the view's center): what the morphing background follows.
    ctx.fillStyle = this.getBackground(game.mode.seed ?? game.mode.name, -eye.y);
    ctx.fillRect(0, 0, this.width, this.height);

    // World space: y up.
    const d = this.dpr;
    const world = [d * ppu, 0, 0, -d * ppu, d * (this.width / 2 - eye.x * ppu), d * (this.height / 2 + eye.y * ppu)];
    ctx.setTransform(...world);

    this.drawGrid(view);
    for (const platform of game.level.platforms) {
      if (platform.kind === 'goal') this.drawGoal(platform, view);
      else this.drawPlatform(platform, view, W);
    }
    if (C.debug.DEBUG_SHOW_WRAP_SEAM) this.drawSeams(view, W);
    // Items: the planted checkpoint, the rope.
    const cp = player.item?.checkpoint;
    if (cp) this.drawCheckpoint(cp, view, W);
    const anchor = player.ropeAnchor;
    if (anchor && !player.dead) this.drawRope(bx, by, anchor.x, anchor.y, view, W);
    // Generator overlay (G): cheap cached shapes, drawn straight onto this
    // canvas (a separate full-screen layer cost more to composite than the lines).
    if (C.debug.DEBUG_SHOW_PATHS && game.level.debug) this.drawPathDebug(ctx, game.level.debug, view, W);
    this.drawDust(frameDt, view, W);
    if (extras.ghosts?.length) this.drawGhosts(extras.ghosts, view, W);
    const ballColor = col(game.ballColor ?? C.player.BALL_COLOR_OPTIONS[0]);
    if (player.dead && player.deathInfo) {
      if (this.shatterFor !== game.deaths) {
        this.shatter = buildShatter(player.deathInfo, player.radius, game.deaths);
        this.shatterFor = game.deaths;
      }
      drawShatter(ctx, this.shatter, deathT, ballColor, eye.x + wrapDelta(this.shatter.x - eye.x));
    } else {
      this.drawBallCopies(bx, by, ba, player, ballColor, view, W);
      this.sense = player.stats.dangerSense && !player.grounded && !player.flying ? this.predictLanding(game, bx, by) : null;
      if (this.sense) this.drawSense(this.sense);
      if (C.debug.DEBUG_SHOW_CONTACTS && player.grounded) this.drawGroundNormal(bx, by, player);
    }

    // Screen space: labels (upright) and the death flash.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawLabels(game.level.labels, view, W);
    for (const g of extras.ghosts ?? []) if (!g.dead) this.drawLabels([{ x: g.x, y: g.y + 1.9, text: g.name }], view, W, g.color);
    if (this.impactLabels?.length) {
      for (const l of this.impactLabels) {
        l.life -= frameDt;
        l.y += frameDt * 0.8;
        if (l.life > 0) this.drawLabels([l], view, W, l.color);
      }
      this.impactLabels = this.impactLabels.filter((l) => l.life > 0);
    }
    if (cp) this.drawLabels([{ x: cp.x, y: cp.y + 3.2, text: `${player.item.charges} respawn${player.item.charges === 1 ? '' : 's'}` }], view, W, C.items.CHECKPOINT_COLOR);
    if (this.sense && !player.dead) this.drawSenseLabel(this.sense);
    if (player.dead) drawDeathFlash(ctx, deathT, this.width, this.height);
  }

  // ------------------------------------------------------------------

  /**
   * Background gradient: the theme's fixed colors, or (BACKGROUND_MORPH) the
   * seeded colors morphing with the depth on screen (render/background.js).
   * Rebuilt only when its colors, the danger grey or the canvas height change.
   */
  getBackground(seed, depth) {
    const morph = C.render.BACKGROUND_MORPH ? this.bgColors.at(seed, depth) : null;
    const key = `${morph?.key ?? 'fixed'}|${this.grey}|${this.height}`;
    if (!this.background || this.backgroundKey !== key) {
      const g = this.ctx.createLinearGradient(0, 0, 0, this.height);
      g.addColorStop(0, this.col(morph ? morph.top : C.render.BACKGROUND_TOP));
      g.addColorStop(1, this.col(morph ? morph.bottom : C.render.BACKGROUND_BOTTOM));
      this.background = g;
      this.backgroundKey = key;
    }
    return this.background;
  }

  drawGrid(view) {
    const { ctx } = this;
    const step = C.render.GRID_SPACING;
    if (!(step > 0)) return;
    ctx.beginPath();
    for (let x = Math.floor(view.left / step) * step; x <= view.right; x += step) {
      ctx.moveTo(x, view.bottom);
      ctx.lineTo(x, view.top);
    }
    for (let y = Math.floor(view.bottom / step) * step; y <= view.top; y += step) {
      ctx.moveTo(view.left, y);
      ctx.lineTo(view.right, y);
    }
    ctx.strokeStyle = this.col(C.render.GRID_COLOR);
    ctx.lineWidth = 1 / this.ppu;
    ctx.stroke();
  }

  getPaths(platform) {
    let paths = this.paths.get(platform);
    if (!paths) {
      const pts = platform.outline;
      const fill = new Path2D();
      const top = new Path2D();
      pts.forEach(([x, y], i) => (i === 0 ? fill.moveTo(x, y) : fill.lineTo(x, y)));
      fill.closePath();
      // Upward-facing edges get a highlight (outline is counter-clockwise,
      // so the outward normal of edge a->b is (dy, -dx)).
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[(i + 1) % pts.length];
        const len = Math.hypot(bx - ax, by - ay);
        if (len > 0 && -(bx - ax) / len > 0.35) {
          top.moveTo(ax, ay);
          top.lineTo(bx, by);
        }
      }
      paths = { fill, top };
      this.paths.set(platform, paths);
    }
    return paths;
  }

  drawPlatform(platform, view, W) {
    const b = platform.bounds;
    if (b.maxY < view.bottom || b.minY > view.top) return;
    const { ctx } = this;
    const paths = this.getPaths(platform);
    const kMin = Math.ceil((view.left - b.maxX) / W);
    const kMax = Math.floor((view.right - b.minX) / W);
    for (let k = kMin; k <= kMax; k++) {
      ctx.save();
      ctx.translate(k * W, 0);
      ctx.fillStyle = this.col(platform.kind === 'placed' ? C.items.PLACED_PLATFORM_COLOR : C.render.PLATFORM_FILL);
      ctx.fill(paths.fill);
      if (platform.shortcut) {
        ctx.fillStyle = this.col(C.shortcuts.SHORTCUT_TINT);
        ctx.fill(paths.fill);
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.lineWidth = C.render.OUTLINE_WIDTH;
      ctx.strokeStyle = this.col(C.render.PLATFORM_OUTLINE);
      ctx.stroke(paths.fill);
      ctx.lineWidth = C.render.OUTLINE_WIDTH * 1.4;
      ctx.strokeStyle = this.col(C.render.PLATFORM_TOP);
      ctx.stroke(paths.top);
      ctx.restore();
    }
  }

  /** The goal: a full-width checkered band (the stage wraps, so it has no ends). */
  drawGoal(platform, view) {
    const b = platform.bounds;
    if (b.maxY < view.bottom || b.minY > view.top) return;
    const { ctx } = this;
    const sq = C.render.GOAL_CHECKER_SIZE;
    const x0 = Math.floor(view.left / sq) * sq;
    ctx.fillStyle = this.col(C.render.GOAL_COLOR_A);
    ctx.fillRect(view.left, b.minY, view.right - view.left, b.maxY - b.minY);
    ctx.fillStyle = this.col(C.render.GOAL_COLOR_B);
    for (let x = x0; x < view.right; x += sq) {
      for (let y = b.maxY - sq, row = 0; y > b.minY - sq; y -= sq, row++) {
        if ((Math.round(x / sq) + row) % 2 === 0) ctx.fillRect(x, Math.max(y, b.minY), sq, Math.min(sq, y + sq - b.minY));
      }
    }
    ctx.beginPath();
    ctx.moveTo(view.left, b.maxY);
    ctx.lineTo(view.right, b.maxY);
    ctx.lineWidth = C.render.OUTLINE_WIDTH * 2;
    ctx.strokeStyle = this.col(C.render.GOAL_EDGE_COLOR);
    ctx.stroke();
  }

  /**
   * Generator debug overlay (toggle with G): path guide lines (one color per
   * path, translucent) and the validated trajectories (white = main, cyan =
   * side-by-side, yellow = merge, orange = shortcut, green = into the goal, magenta = assist gap;
   * thicker = needs a jump).
   *
   * Built once per stage into a few Path2D shapes per height band and style,
   * so a frame only issues a handful of strokes for the bands in view. (Drawing
   * hundreds of separate, dashed lines every frame made Chrome switch the
   * canvas into a slower mode for the rest of the run.) No dashes: dashed
   * strokes are expensive to draw.
   */
  drawPathDebug(ctx, debug, view, W) {
    const cache = this.getPathDebugCache(debug, W);
    ctx.lineJoin = 'bevel'; // round joins add geometry at every vertex
    for (const band of cache) {
      if (band.maxY < view.bottom || band.minY > view.top) continue;
      const kMin = Math.ceil((view.left - band.maxX) / W);
      const kMax = Math.floor((view.right - band.minX) / W);
      for (let k = kMin; k <= kMax; k++) {
        ctx.save();
        ctx.translate(k * W, 0);
        for (const layer of band.layers) {
          ctx.lineWidth = layer.width / this.ppu;
          ctx.strokeStyle = layer.color;
          ctx.stroke(layer.path);
        }
        ctx.restore();
      }
    }
  }

  /** Bands of the overlay: [{minY, maxY, minX, maxX, layers: [{color, width, path}]}]. */
  getPathDebugCache(debug, W) {
    if (this.pathDebugFor === debug && this.pathDebugW === W && this.pathDebugVersion === debug.version) return this.pathDebugCache;
    // Lines are grouped into small cells (BAND tall, XCELL wide) so a frame
    // only draws the cells near the view. Presentation-only sizes.
    const BAND = 25;
    const XCELL = 30;
    const guideColors = ['#ff6b6b', '#ffd93b', '#6bff8e', '#6bc5ff', '#c56bff', '#ff9f43', '#4dfff3', '#ff6bd5'];
    // Opaque colors (no blending where lines overlap).
    const edgeColor = { main: '#9a9db8', side: '#4fc6e6', merge: '#e6c552', shortcut: '#e6913f', goal: '#6fe08a' };
    const bands = new Map();
    const add = (raw, color, width) => {
      if (!raw || raw.length < 2) return;
      // Fewer vertices = less work for the GPU each frame; 0.06 units is
      // well under a pixel in map view and about a pixel up close.
      const pts = simplifyLine(raw, 0.06);
      // Bring the line into [0, W) by its first point; wrapped copies are drawn per frame.
      const shift = -Math.floor(pts[0][0] / W) * W;
      let maxY = -Infinity;
      for (const p of pts) maxY = Math.max(maxY, p[1]);
      const key = `${Math.floor(-maxY / BAND)}:${Math.floor((pts[0][0] + shift) / XCELL)}`;
      let band = bands.get(key);
      if (!band) bands.set(key, (band = { minY: Infinity, maxY: -Infinity, minX: Infinity, maxX: -Infinity, layers: new Map() }));
      const id = `${color}|${width}`;
      let layer = band.layers.get(id);
      if (!layer) band.layers.set(id, (layer = { color, width, path: new Path2D() }));
      pts.forEach(([x, y], i) => {
        const sx = x + shift;
        if (i === 0) layer.path.moveTo(sx, y);
        else layer.path.lineTo(sx, y);
        band.minX = Math.min(band.minX, sx);
        band.maxX = Math.max(band.maxX, sx);
        band.minY = Math.min(band.minY, y);
        band.maxY = Math.max(band.maxY, y);
      });
    };
    // Long lines (guides run the whole stage) are cut at band boundaries so
    // each piece only gets drawn when its band is in view.
    const addSplit = (pts, color, width) => {
      let seg = [];
      let segBand = null;
      for (const p of pts) {
        const b = Math.floor(-p[1] / BAND);
        if (segBand !== null && b !== segBand) {
          seg.push(p); // overlap one point so pieces join up
          add(seg, color, width);
          seg = [seg[seg.length - 2]];
        }
        segBand = b;
        seg.push(p);
      }
      add(seg, color, width);
    };
    for (const g of debug.guides) addSplit(g.points, guideColors[g.id % guideColors.length] + '99', 3);
    // Assist gaps (Infinite, deep): magenta, thick.
    for (const e of debug.edges) add(e.points, e.assist ? '#ff6bd5' : (edgeColor[e.kind] ?? '#fff'), e.assist ? 3.5 : e.jump ? 3 : 1.5);
    this.pathDebugCache = [...bands.values()].map((b) => ({ ...b, layers: [...b.layers.values()] }));
    this.pathDebugFor = debug;
    this.pathDebugW = W;
    this.pathDebugVersion = debug.version; // streamed levels (Infinite) bump this
    return this.pathDebugCache;
  }

  /**
   * Danger Sense: follow the ball's current fall (gravity only, no steering)
   * through the real physics world, up to dangerSenseRange units along the
   * path, and report where it would hit and how hard (by the impact rule).
   */
  predictLanding(game, bx, by) {
    const pl = game.player;
    const W = C.world.STAGE_WIDTH;
    const g = C.world.GRAVITY;
    const r = pl.radius;
    const v = pl.velocity;
    let x = bx;
    let y = by;
    let vx = v.x;
    let vy = v.y;
    let dist = 0;
    const dt = 1 / 60;
    const capCos = Math.cos((C.death.IMPACT_FALL_CAP_MAX_SLOPE * Math.PI) / 180);
    for (let i = 0; i < 300 && dist < pl.stats.dangerSenseRange; i++) {
      const nx = x + vx * dt;
      const ny = y + vy * dt;
      // Cast from the ball's lowest point (most landings hit with the bottom).
      const shift = -Math.floor(x / W) * W;
      let hit = null;
      game.world.rayCast({ x: x + shift, y: y - r }, { x: nx + shift, y: ny - r }, (fixture, point, normal, fraction) => {
        if (fixture.getBody() === pl.body || fixture.isSensor()) return -1;
        hit = { x: point.x - shift, y: point.y, nx: normal.x, ny: normal.y };
        return fraction;
      });
      if (hit) {
        const approach = Math.max(0, -(vx * hit.nx + vy * hit.ny));
        const fall = Math.max(0, -vy);
        const impact = hit.ny >= capCos - 1e-6 ? Math.min(approach, fall) : approach;
        return { ...hit, fromX: bx, fromY: by, impact, ratio: impact / pl.stats.deathImpactSpeed };
      }
      dist += Math.hypot(nx - x, ny - y);
      x = nx;
      y = ny;
      vy -= g * dt;
    }
    return null;
  }

  senseColor(ratio) {
    const c = C.render.DANGER_SENSE_COLORS;
    return ratio >= 1 ? c.lethal : ratio >= C.death.DANGER_WARNING_RATIO ? c.warn : c.safe;
  }

  drawSense(sense) {
    const { ctx } = this;
    const color = this.senseColor(sense.ratio);
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(sense.fromX, sense.fromY);
    ctx.lineTo(sense.x, sense.y);
    ctx.lineWidth = 1.5 / this.ppu;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sense.x, sense.y, 0.45, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  drawSenseLabel(sense) {
    const { ctx, eye, ppu } = this;
    const sx = this.width / 2 + (sense.x - eye.x) * ppu;
    const sy = this.height / 2 - (sense.y - eye.y) * ppu;
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = this.senseColor(sense.ratio);
    ctx.fillText(`${sense.impact.toFixed(0)}${sense.ratio >= 1 ? ' ☠' : ''}`, sx, sy - 8);
  }

  drawSeams(view, W) {
    const { ctx } = this;
    ctx.save();
    ctx.setLineDash([0.5, 0.5]);
    ctx.lineWidth = 2 / this.ppu;
    ctx.strokeStyle = 'rgba(255, 90, 90, 0.6)';
    ctx.beginPath();
    for (let x = Math.ceil(view.left / W) * W; x <= view.right; x += W) {
      ctx.moveTo(x, view.bottom);
      ctx.lineTo(x, view.top);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** A presentation event (ui/events.js): dust and camera shake on hard landings and deaths. */
  addEvent(ev, radius = C.ball.BALL_RADIUS) {
    const R = C.render;
    if (this.showImpacts && (ev.type === 'land' || ev.type === 'death') && ev.impact !== undefined) {
      // Impact speed of each landing, colored safe / warning / lethal.
      const ratio = ev.impact / ev.lethal;
      const color = ratio > 1 ? R.DANGER_SENSE_COLORS.lethal : ratio >= C.death.DANGER_WARNING_RATIO ? R.DANGER_SENSE_COLORS.warn : R.DANGER_SENSE_COLORS.safe;
      (this.impactLabels ??= []).push({ x: ev.x, y: ev.y + 1.6, text: ev.impact.toFixed(1), color, life: 1.6 });
    }
    if (ev.type === 'death') this.shake = 1;
    if (ev.type !== 'land') return;
    if (ev.strength >= R.CAMERA_SHAKE_MIN) this.shake = Math.max(this.shake ?? 0, (ev.strength - R.CAMERA_SHAKE_MIN) / (1 - R.CAMERA_SHAKE_MIN));
    if (ev.strength < R.LANDING_DUST_MIN) return;
    this.dust ??= [];
    this.dustRng ??= new Rng(0xd057);
    const n = Math.round(R.LANDING_DUST_COUNT * ev.strength);
    for (let i = 0; i < n; i++) {
      const dir = this.dustRng.chance(0.5) ? 1 : -1;
      const sp = 2 + 8 * ev.strength * this.dustRng.next();
      this.dust.push({
        x: ev.x + dir * this.dustRng.range(0, radius * 0.6),
        y: ev.y - radius * 0.85,
        vx: dir * sp,
        vy: this.dustRng.range(0.5, 3.5),
        life: 1,
        size: this.dustRng.range(0.12, 0.28),
      });
    }
  }

  drawDust(dt, view, W) {
    if (!this.dust?.length) return;
    const { ctx } = this;
    ctx.fillStyle = this.col(C.render.DUST_COLOR);
    for (const d of this.dust) {
      d.life -= dt * 2.2;
      d.vx *= 1 - Math.min(1, dt * 4);
      d.vy -= 6 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.life <= 0) continue;
      ctx.globalAlpha = d.life * 0.7;
      const x = view.left + ((((d.x - view.left) % W) + W) % W);
      ctx.beginPath();
      ctx.arc(x, d.y, d.size * (0.6 + d.life * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.dust = this.dust.filter((d) => d.life > 0);
  }

  /** Checkpoint: a small flag on a pole, at every wrapped copy in view. */
  drawCheckpoint(cp, view, W) {
    if (cp.y < view.bottom - 4 || cp.y > view.top + 4) return;
    const { ctx } = this;
    const base = cp.y - C.ball.BALL_RADIUS;
    for (let k = Math.ceil((view.left - 2 - cp.x) / W); k <= Math.floor((view.right + 2 - cp.x) / W); k++) {
      const x = cp.x + k * W;
      ctx.lineWidth = 0.12;
      ctx.strokeStyle = this.col('#d8dcef');
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.lineTo(x, base + 2.6);
      ctx.stroke();
      ctx.fillStyle = this.col(C.items.CHECKPOINT_COLOR);
      ctx.beginPath();
      ctx.moveTo(x, base + 2.6);
      ctx.lineTo(x + 1.3, base + 2.2);
      ctx.lineTo(x, base + 1.8);
      ctx.closePath();
      ctx.fill();
    }
  }

  /** Rope: a line from the ball to its anchor (same wrap frame as the ball). */
  drawRope(bx, by, ax, ay, view, W) {
    const { ctx } = this;
    ctx.lineWidth = 0.1;
    ctx.lineCap = 'round';
    ctx.strokeStyle = this.col(C.items.ROPE_COLOR);
    const lo = Math.min(bx, ax);
    const hi = Math.max(bx, ax);
    for (let k = Math.ceil((view.left - hi) / W); k <= Math.floor((view.right - lo) / W); k++) {
      ctx.beginPath();
      ctx.moveTo(bx + k * W, by);
      ctx.lineTo(ax + k * W, ay);
      ctx.stroke();
      ctx.fillStyle = this.col(C.items.ROPE_COLOR);
      ctx.beginPath();
      ctx.arc(ax + k * W, ay, 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Party: the other players, semi-transparent (no collisions), at every wrapped copy in view. */
  drawGhosts(ghosts, view, W) {
    const { ctx } = this;
    const r = C.ball.BALL_RADIUS;
    ctx.globalAlpha = C.party.PARTY_GHOST_ALPHA;
    for (const g of ghosts) {
      if (g.dead || g.y < view.bottom - 2 || g.y > view.top + 2) continue;
      const kMin = Math.ceil((view.left - r - g.x) / W);
      const kMax = Math.floor((view.right + r - g.x) / W);
      for (let k = kMin; k <= kMax; k++) drawBall(ctx, g.x + k * W, g.y, r, g.a, this.col(g.color));
    }
    ctx.globalAlpha = 1;
  }

  drawBallCopies(bx, by, angle, player, color, view, W) {
    const r = player.radius;
    const kMin = Math.ceil((view.left - r - bx) / W);
    const kMax = Math.floor((view.right + r - bx) / W);
    for (let k = kMin; k <= kMax; k++) drawBall(this.ctx, bx + k * W, by, r, angle, color);
  }

  drawGroundNormal(bx, by, player) {
    const { ctx } = this;
    const n = player.groundNormal;
    const r = player.radius;
    ctx.beginPath();
    ctx.moveTo(bx - n.x * r, by - n.y * r);
    ctx.lineTo(bx + n.x * r * 0.8, by + n.y * r * 0.8);
    ctx.lineWidth = 2 / this.ppu;
    ctx.strokeStyle = '#7dffb0';
    ctx.stroke();
  }

  drawLabels(labels, view, W, color = C.render.LABEL_COLOR) {
    if (!labels.length) return;
    const { ctx, ppu } = this;
    ctx.font = `600 ${Math.max(9, C.render.LABEL_SIZE * ppu)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = this.col(color);
    const pad = 20; // world units: generous half-width allowance for a label's text
    for (const label of labels) {
      if (label.y < view.bottom - 2 || label.y > view.top + 2) continue;
      const kMin = Math.ceil((view.left - pad - label.x) / W);
      const kMax = Math.floor((view.right + pad - label.x) / W);
      for (let k = kMin; k <= kMax; k++) {
        const sx = this.width / 2 + (label.x + k * W - this.eye.x) * ppu;
        const sy = this.height / 2 - (label.y - this.eye.y) * ppu;
        ctx.fillText(label.text, sx, sy);
      }
    }
  }
}

/** Douglas-Peucker line simplification: keeps points that deviate more than tol. */
function simplifyLine(pts, tol) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let worst = -1;
    let worstD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const shadeCache = new WeakMap(); // ctx -> Map(radius -> gradient)

/** The ball: base color, a rotating stripe and dimples (so spin reads), fixed lighting. */
export function drawBall(ctx, x, y, r, angle, color) {
  ctx.save();
  ctx.translate(x, y);

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  // Rotating details, clipped to the ball.
  ctx.save();
  ctx.clip();
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.fillRect(-r, -r * 0.18, r * 2, r * 0.36);
  ctx.beginPath();
  ctx.arc(r * 0.55, r * 0.5, r * 0.14, 0, Math.PI * 2);
  ctx.arc(-r * 0.55, -r * 0.5, r * 0.14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fill();
  ctx.restore();

  // Fixed shading: light from the upper left (y is up in world space).
  // Built once per radius (gradients are used in the current transform).
  let byR = shadeCache.get(ctx);
  if (!byR) shadeCache.set(ctx, (byR = new Map()));
  let shade = byR.get(r);
  if (!shade) {
    shade = ctx.createRadialGradient(-r * 0.35, r * 0.4, r * 0.1, 0, 0, r);
    shade.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
    shade.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0.3)');
    byR.set(r, shade);
  }
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.lineWidth = r * 0.1;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.stroke();
  ctx.restore();
}
