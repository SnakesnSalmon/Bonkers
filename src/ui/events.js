/**
 * Presentation events (sound, particles, camera shake), read from the game
 * state after each tick. Purely observational: nothing here changes the
 * simulation, so replays and recordings are unaffected.
 *
 * Events: {type, strength (0..1), x, y}
 *   jump, land (strength = impact / lethal impact), death, goal, place
 *   (platform), rope, ropeMiss, checkpoint, respawn, pound, brake
 */
export class GameEvents {
  constructor() {
    this.player = null;
  }

  /** Events since the previous call (call once per tick, after game.tick). */
  afterTick(game) {
    const pl = game.player;
    const out = [];
    const p = pl.position;
    const at = (type, strength = 1) => out.push({ type, strength, x: p.x, y: p.y });
    if (pl !== this.player) {
      // A new ball (restart / new run): start over without events.
      this.player = pl;
      this.snap(game);
      return out;
    }
    const s = this.state;
    if (game.deaths > s.deaths) {
      at('death');
      if (pl.deathInfo) Object.assign(out[out.length - 1], { impact: pl.deathInfo.impact, lethal: pl.stats.deathImpactSpeed });
    }
    if (!pl.dead) {
      if (pl.jumpCount > s.jumps) at('jump');
      if (pl.grounded && !s.grounded && !pl.flying) {
        const lethal = pl.stats.deathImpactSpeed;
        at('land', Math.min(1, pl.lastImpact / lethal));
        out[out.length - 1].impact = pl.lastImpact;
        out[out.length - 1].lethal = lethal;
      }
      if (pl.rope && !s.rope) at('rope');
      if (pl.ropeMissTick !== s.ropeMiss) at('ropeMiss');
      if (game.placed.length > s.placed) at('place');
      if (pl.item?.checkpoint && pl.item.checkpoint !== s.checkpoint) at('checkpoint');
      if (pl.respawnId !== s.respawnId && s.respawnId !== undefined) at('respawn');
      if (pl.cooldowns.groundPound > s.pound) at('pound');
      if (pl.cooldowns.airBrake > s.brake) at('brake');
    }
    if (game.mode.goalReached && !s.goal) at('goal');
    this.snap(game);
    return out;
  }

  snap(game) {
    const pl = game.player;
    this.state = {
      deaths: game.deaths,
      jumps: pl.jumpCount,
      grounded: pl.grounded,
      rope: !!pl.rope,
      ropeMiss: pl.ropeMissTick,
      placed: game.placed.length,
      checkpoint: pl.item?.checkpoint ?? null,
      respawnId: pl.respawnId,
      pound: pl.cooldowns.groundPound,
      brake: pl.cooldowns.airBrake,
      goal: !!game.mode.goalReached,
    };
  }
}
