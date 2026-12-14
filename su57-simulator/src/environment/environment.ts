/**
 * MODULE 6 — ENVIRONMENT: configurable atmospheric environment (ISA + wind + Dryden turbulence +
 * weather presets). Weather presets set visibility/cloud/rain (visual & sensor effects) together
 * with wind and turbulence (physical effects). Rain and clouds are NOT modelled aerodynamically.
 */
import type { Vec3 } from '../core/math';
import { atmosphere, gravity, type AtmosphereState } from './isa';
import { DrydenTurbulence } from './turbulence';
import { windVectorNED } from './wind';
import { G0, P0_ISA } from '../core/constants';

export type WeatherPreset = 'clear' | 'cloudy' | 'rain' | 'windy' | 'turbulent' | 'custom';

export interface EnvironmentConfig {
  deltaISA: number; // K
  seaLevelPressure: number; // Pa
  windSpeed: number; // m/s at 10 m AGL
  windFromDeg: number; // meteorological direction, deg true
  turbulenceSigma: number; // vertical gust RMS σw, m/s
  turbulenceSeed: number;
  visibility: number; // m (meteorological visibility, Koschmieder 2 % contrast)
  cloudCover: number; // 0..1
  cloudBase: number; // m MSL
  cloudTop: number; // m MSL
  rain: number; // 0..1 intensity (visual)
  weather: WeatherPreset;
  constantGravity: boolean; // true: g = g0 everywhere (used by conservation tests)
}

export const DEFAULT_ENVIRONMENT: EnvironmentConfig = {
  deltaISA: 0,
  seaLevelPressure: P0_ISA,
  windSpeed: 0,
  windFromDeg: 270,
  turbulenceSigma: 0,
  turbulenceSeed: 1234,
  visibility: 40000,
  cloudCover: 0,
  cloudBase: 2500,
  cloudTop: 3500,
  rain: 0,
  weather: 'clear',
  constantGravity: false,
};

export const WEATHER_PRESETS: Record<Exclude<WeatherPreset, 'custom'>, Partial<EnvironmentConfig> & { label: string; description: string }> = {
  clear: {
    label: 'Clear',
    description: 'ISA day, calm wind, no turbulence, 40 km visibility.',
    windSpeed: 0,
    turbulenceSigma: 0,
    visibility: 40000,
    cloudCover: 0,
    rain: 0,
  },
  cloudy: {
    label: 'Cloudy',
    description: 'Broken cumulus layer 1.5–2.8 km, light wind, light turbulence in the boundary layer.',
    windSpeed: 4,
    windFromDeg: 240,
    turbulenceSigma: 0.6,
    visibility: 18000,
    cloudCover: 0.65,
    cloudBase: 1500,
    cloudTop: 2800,
    rain: 0,
  },
  rain: {
    label: 'Rain',
    description: 'Overcast 700–2500 m, moderate rain (visual only), 5 km visibility, ΔT −5 K.',
    windSpeed: 7,
    windFromDeg: 210,
    turbulenceSigma: 1.0,
    visibility: 5000,
    cloudCover: 0.95,
    cloudBase: 700,
    cloudTop: 2500,
    rain: 0.8,
    deltaISA: -5,
  },
  windy: {
    label: 'Wind',
    description: '12 m/s surface wind from 300° (crosswind on runway 09/27), light turbulence.',
    windSpeed: 12,
    windFromDeg: 300,
    turbulenceSigma: 1.0,
    visibility: 30000,
    cloudCover: 0.2,
    cloudBase: 2000,
    cloudTop: 2600,
    rain: 0,
  },
  turbulent: {
    label: 'Turbulence',
    description: 'Moderate Dryden turbulence σw = 3 m/s, 8 m/s wind from 250°.',
    windSpeed: 8,
    windFromDeg: 250,
    turbulenceSigma: 3.0,
    visibility: 25000,
    cloudCover: 0.35,
    cloudBase: 1800,
    cloudTop: 3200,
    rain: 0,
  },
};

export interface EnvironmentSample {
  atmos: AtmosphereState;
  g: number; // gravitational acceleration, m/s²
  windNED: Vec3; // mean wind (air-mass velocity), m/s
  gustBody: Vec3; // turbulence velocity, body axes, m/s
  gustRates: Vec3; // turbulence angular rates, body axes, rad/s
}

export class Environment {
  config: EnvironmentConfig;
  readonly turbulence: DrydenTurbulence;
  /** Terrain elevation (flat airfield), m MSL. */
  readonly terrainElevation = 0;

  constructor(config: Partial<EnvironmentConfig> = {}) {
    this.config = { ...DEFAULT_ENVIRONMENT, ...config };
    this.turbulence = new DrydenTurbulence(this.config.turbulenceSeed);
  }

  setConfig(patch: Partial<EnvironmentConfig>): void {
    const seedChanged = patch.turbulenceSeed !== undefined && patch.turbulenceSeed !== this.config.turbulenceSeed;
    this.config = { ...this.config, ...patch };
    if (seedChanged) this.turbulence.reset(this.config.turbulenceSeed);
  }

  applyPreset(p: Exclude<WeatherPreset, 'custom'>): void {
    const { label: _l, description: _d, ...rest } = WEATHER_PRESETS[p];
    this.setConfig({ ...DEFAULT_ENVIRONMENT, turbulenceSeed: this.config.turbulenceSeed, ...rest, weather: p });
  }

  reset(seed = this.config.turbulenceSeed): void {
    this.config.turbulenceSeed = seed;
    this.turbulence.reset(seed);
  }

  /** Advance stochastic states (call once per physics step, before sampling). */
  step(dt: number, tas: number, hAGL: number): void {
    this.turbulence.step(dt, tas, hAGL, this.config.turbulenceSigma);
  }

  atmosphereAt(hMSL: number): AtmosphereState {
    return atmosphere(hMSL, { deltaISA: this.config.deltaISA, seaLevelPressure: this.config.seaLevelPressure });
  }

  gravityAt(hMSL: number): number {
    return this.config.constantGravity ? G0 : gravity(hMSL);
  }

  sample(hMSL: number): EnvironmentSample {
    const hAGL = hMSL - this.terrainElevation;
    return {
      atmos: this.atmosphereAt(hMSL),
      g: this.gravityAt(hMSL),
      windNED: windVectorNED(this.config.windSpeed, this.config.windFromDeg, hAGL),
      gustBody: this.turbulence.vel,
      gustRates: this.turbulence.rates,
    };
  }
}
