/**
 * Camera: smoothly follows the ball across the wrap seam and looks ahead in
 * the direction of fall. Presentation only; nothing here affects gameplay,
 * so it may run at the display frame rate.
 */
import { CONFIG as C } from '../config.js';
import { wrapX, wrapDelta } from '../core/wrap.js';

export class Camera {
  constructor() {
    this.x = 0; // always kept in [0, STAGE_WIDTH)
    this.y = 0;
  }

  targetY(ballY, vy) {
    const cam = C.camera;
    const fall = Math.min(1, Math.max(0, -vy / cam.CAMERA_LOOKAHEAD_SPEED));
    return ballY - cam.CAMERA_VERTICAL_BIAS - cam.CAMERA_LOOKAHEAD * fall;
  }

  snap(ballX, ballY) {
    this.x = C.world.WRAP_AROUND ? wrapX(ballX) : ballX;
    this.y = this.targetY(ballY, 0);
  }

  /** @param {number} dt real frame time in seconds */
  update(ballX, ballY, vy, dt) {
    // CAMERA_SMOOTHING is "fraction closed per 1/60 s"; convert to this frame.
    const s = Math.min(1, Math.max(0, C.camera.CAMERA_SMOOTHING));
    const k = 1 - Math.pow(1 - s, dt * 60);
    this.x = C.world.WRAP_AROUND ? wrapX(this.x + wrapDelta(ballX - this.x) * k) : this.x + (ballX - this.x) * k;
    this.y += (this.targetY(ballY, vy) - this.y) * k;
  }

  /** Pixels per world unit for a viewport of the given CSS size (mapView = zoomed out overview). */
  pixelsPerUnit(viewW, viewH, mapView = false) {
    const size = mapView ? C.camera.CAMERA_MAP_VIEW_SIZE : C.camera.CAMERA_VIEW_SIZE / C.camera.CAMERA_ZOOM;
    return Math.min(viewW, viewH) / size;
  }
}
