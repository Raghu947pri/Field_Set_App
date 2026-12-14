/**
 * MODULE 8 — COCKPIT INSTRUMENTATION (public API).
 * All instruments read only from SimSnapshot (src/fdm/snapshot.ts).
 */
export { CanvasInstrument, palette, resetPalette, type Palette } from './common';
export { ADI, paintAdi, paintHorizon } from './adi';
export { AirspeedIndicator, paintAsi, ASI_GENERIC_LIMITS_KMH } from './airspeed';
export { Altimeter, paintAltimeter } from './altimeter';
export { VerticalSpeedIndicator, paintVsi, type VsiUnit } from './vsi';
export { HeadingIndicator, paintHsi } from './heading';
export { AoaIndicator, paintAoa } from './aoa';
export { GMeter, paintGMeter } from './gmeter';
export { EngineDisplay, paintEngineDisplay, EMD_DESIGN } from './engineDisplay';
export {
  FlightClock,
  Annunciator,
  ANNUNCIATOR_LIGHTS,
  formatFlightTime,
  paintAnnunciator,
  paintClock,
} from './annunciator';
export { InstrumentPanel, type InstrumentPanelOptions } from './panel';
export { Hud, type HudView } from './hud';
export { renderMfdPage, type MfdPage, type MfdOptions } from './mfd';
